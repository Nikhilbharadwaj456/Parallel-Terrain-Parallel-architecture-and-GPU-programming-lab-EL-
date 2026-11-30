#!/usr/bin/env python3
"""Fetch and cache real Copernicus GLO-30 terrain grids for the C workloads."""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import shutil
import sys
import tempfile
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT
from rasterio.warp import transform


SOURCE_ID = "copernicus-glo30-public"
SOURCE_NAME = "Copernicus DEM GLO-30 Public"
SOURCE_DESCRIPTION = (
    "Digital Surface Model (DSM) derived primarily from the TanDEM-X radar mission; "
    "surface elevations may include buildings and vegetation."
)
SOURCE_RESOLUTION = "10 arc-seconds (approximately 30 m at the equator)"
SOURCE_BASE_URL = "https://copernicus-dem-30m.s3.amazonaws.com"
SOURCE_LICENSE_URL = (
    "https://dataspace.copernicus.eu/explore-data/data-collections/"
    "copernicus-contributing-missions/collections-description/COP-DEM"
)
NODATA = np.float32(-9999.0)
DEFAULT_GRID_SIZE = 128
DEFAULT_CELL_SIZE_M = 30.0
MAX_GRID_SIZE = 1024
CACHE_SCHEMA_VERSION = 1
HTTP_TIMEOUT_SECONDS = 20
if os.name == "nt":
    CACHE_BASE_DIR = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local"))
elif sys.platform == "darwin":
    CACHE_BASE_DIR = Path.home() / "Library" / "Caches"
else:
    CACHE_BASE_DIR = Path(os.environ.get("XDG_CACHE_HOME", Path.home() / ".cache"))
DEFAULT_CACHE_DIR = CACHE_BASE_DIR / "ParallelTerrainLab" / "copernicus-glo30"


class CopernicusDEMError(RuntimeError):
    """Raised when real Copernicus elevation data cannot be retrieved or used."""


class CoverageUnavailableError(CopernicusDEMError):
    """Raised when the requested grid is not fully covered by source data."""


@dataclass(frozen=True)
class DEMCacheEntry:
    dataset_id: str
    prefix: Path
    metadata: dict[str, Any]
    cache_hit: bool


def _validate_request(
    latitude: float,
    longitude: float,
    size: int,
    cell_size_m: float,
) -> tuple[float, float, int, float]:
    try:
        latitude = float(latitude)
        longitude = float(longitude)
        cell_size_m = float(cell_size_m)
    except (TypeError, ValueError) as exc:
        raise CopernicusDEMError("Latitude, longitude and cell size must be numeric.") from exc

    if not math.isfinite(latitude) or not -90.0 <= latitude <= 90.0:
        raise CopernicusDEMError("Latitude must be finite and between -90 and 90 degrees.")
    if not math.isfinite(longitude) or not -180.0 <= longitude <= 180.0:
        raise CopernicusDEMError("Longitude must be finite and between -180 and 180 degrees.")
    if latitude > 84.0:
        raise CoverageUnavailableError(
            "Copernicus GLO-30 coverage is not available north of 84 degrees."
        )
    if isinstance(size, bool) or not isinstance(size, int) or not 1 <= size <= MAX_GRID_SIZE:
        raise CopernicusDEMError(f"Grid size must be an integer from 1 to {MAX_GRID_SIZE}.")
    if not math.isfinite(cell_size_m) or not 1.0 <= cell_size_m <= 1000.0:
        raise CopernicusDEMError("Grid cell size must be between 1 and 1000 metres.")

    if longitude == 180.0:
        longitude = -180.0
    return latitude, longitude, size, cell_size_m


def _tile_id(latitude: float, longitude: float) -> str:
    south = math.floor(latitude)
    west = math.floor(longitude)
    northing = f"{'N' if south >= 0 else 'S'}{abs(south):02d}_00"
    easting = f"{'E' if west >= 0 else 'W'}{abs(west):03d}_00"
    return f"Copernicus_DSM_COG_10_{northing}_{easting}_DEM"


def _tile_url(tile_id: str) -> str:
    return f"{SOURCE_BASE_URL}/{tile_id}/{tile_id}.tif"


def _target_crs(latitude: float, longitude: float) -> str:
    if latitude < -80.0:
        return "EPSG:3031"
    zone = min(60, max(1, math.floor((longitude + 180.0) / 6.0) + 1))
    return f"EPSG:{32600 + zone if latitude >= 0.0 else 32700 + zone}"


def _candidate_tiles(
    latitude: float,
    longitude: float,
    size: int,
    cell_size_m: float,
    target_crs: str,
) -> list[str]:
    half_extent = size * cell_size_m / 2.0
    center_xs, center_ys = transform(
        "EPSG:4326", target_crs, [longitude], [latitude]
    )
    center_x, center_y = center_xs[0], center_ys[0]
    left = center_x - half_extent
    right = center_x + half_extent
    bottom = center_y - half_extent
    top = center_y + half_extent

    edge = np.linspace(0.0, size, size + 1)
    xs = np.concatenate((
        left + edge * cell_size_m,
        left + edge * cell_size_m,
        np.full(size + 1, left),
        np.full(size + 1, right),
    ))
    ys = np.concatenate((
        np.full(size + 1, top),
        np.full(size + 1, bottom),
        top - edge * cell_size_m,
        top - edge * cell_size_m,
    ))
    longitudes, latitudes = transform(target_crs, "EPSG:4326", xs.tolist(), ys.tolist())

    tile_ids: set[str] = set()
    for tile_lat, tile_lon in zip(latitudes, longitudes):
        if not math.isfinite(tile_lat) or not math.isfinite(tile_lon):
            continue
        if not -90.0 <= tile_lat < 90.0:
            continue
        normalized_lon = (tile_lon + 180.0) % 360.0 - 180.0
        tile_ids.add(_tile_id(tile_lat, normalized_lon))
    return sorted(tile_ids)


def _tile_exists(url: str) -> bool:
    request = Request(url, method="HEAD", headers={"User-Agent": "ParallelTerrainLab/1.0"})
    try:
        with urlopen(request, timeout=HTTP_TIMEOUT_SECONDS) as response:
            return response.status == 200
    except HTTPError as exc:
        if exc.code == 404:
            return False
        raise CopernicusDEMError(
            f"Copernicus data service returned HTTP {exc.code} for {url}."
        ) from exc
    except (URLError, TimeoutError, OSError) as exc:
        raise CopernicusDEMError(f"Could not contact Copernicus data service: {exc}") from exc


def _fetch_copernicus_grid(
    latitude: float,
    longitude: float,
    size: int,
    cell_size_m: float,
) -> tuple[np.ndarray, dict[str, Any]]:
    target_crs = _target_crs(latitude, longitude)
    center_xs, center_ys = transform(
        "EPSG:4326", target_crs, [longitude], [latitude]
    )
    center_x, center_y = center_xs[0], center_ys[0]
    left = center_x - size * cell_size_m / 2.0
    top = center_y + size * cell_size_m / 2.0
    grid_transform = from_origin(left, top, cell_size_m, cell_size_m)

    tile_ids = _candidate_tiles(latitude, longitude, size, cell_size_m, target_crs)
    available_tiles = [
        tile_id for tile_id in tile_ids if _tile_exists(_tile_url(tile_id))
    ]
    if not available_tiles:
        raise CoverageUnavailableError(
            "Copernicus GLO-30 has no source tiles for this location. "
            "Ocean areas and some unreleased tiles are not covered."
        )

    grid = np.full((size, size), NODATA, dtype=np.float32)
    opened_tiles: list[str] = []
    try:
        with rasterio.Env(
            GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
            GDAL_HTTP_TIMEOUT=str(HTTP_TIMEOUT_SECONDS),
            CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif",
        ):
            for tile_id in available_tiles:
                url = _tile_url(tile_id)
                try:
                    with rasterio.open(url) as source:
                        with WarpedVRT(
                            source,
                            crs=target_crs,
                            transform=grid_transform,
                            width=size,
                            height=size,
                            resampling=Resampling.bilinear,
                            nodata=float(NODATA),
                        ) as warped:
                            values = warped.read(1, masked=True)
                except rasterio.errors.RasterioIOError as exc:
                    raise CopernicusDEMError(
                        f"Could not read Copernicus tile {tile_id}: {exc}"
                    ) from exc

                data = np.asarray(values.data, dtype=np.float32)
                valid = ~np.ma.getmaskarray(values) & np.isfinite(data)
                fill = (grid == NODATA) & valid
                grid[fill] = data[fill]
                if np.any(valid):
                    opened_tiles.append(tile_id)
    except rasterio.errors.RasterioError as exc:
        raise CopernicusDEMError(f"Could not process Copernicus elevation data: {exc}") from exc

    valid_cells = int(np.count_nonzero(np.isfinite(grid) & (grid != NODATA)))
    if valid_cells != size * size:
        coverage = valid_cells / (size * size) * 100.0
        raise CoverageUnavailableError(
            f"Copernicus GLO-30 covers only {coverage:.1f}% of this grid. "
            "A complete elevation grid is required for analysis; no synthetic "
            "values were substituted."
        )

    return grid, {
        "projection": target_crs,
        "source_tiles": opened_tiles,
        "coverage_fraction": 1.0,
        "center_projected_m": [center_x, center_y],
        "grid_bounds_projected_m": [
            left,
            top - size * cell_size_m,
            left + size * cell_size_m,
            top,
        ],
    }


def _cache_key(latitude: float, longitude: float, size: int, cell_size_m: float) -> str:
    request = {
        "schema": CACHE_SCHEMA_VERSION,
        "source": SOURCE_ID,
        "latitude": round(latitude, 6),
        "longitude": round(longitude, 6),
        "size": size,
        "cell_size_m": cell_size_m,
    }
    encoded = json.dumps(request, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()[:24]


def _read_cache(directory: Path, cache_key: str, size: int) -> dict[str, Any] | None:
    prefix = directory / "dem"
    binary_path = prefix.with_suffix(".bin")
    metadata_path = prefix.with_suffix(".meta")
    provenance_path = directory / "provenance.json"
    if not binary_path.is_file() or not metadata_path.is_file() or not provenance_path.is_file():
        return None
    if binary_path.stat().st_size != size * size * np.dtype("<f4").itemsize:
        return None
    try:
        metadata = json.loads(provenance_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise CopernicusDEMError(f"Could not read cached provenance at {provenance_path}: {exc}") from exc
    if (
        metadata.get("cache_key") != cache_key
        or metadata.get("rows") != size
        or metadata.get("cols") != size
        or metadata.get("cache_schema_version") != CACHE_SCHEMA_VERSION
    ):
        return None
    return metadata


def get_or_fetch_dem(
    latitude: float,
    longitude: float,
    *,
    cache_dir: Path | str = DEFAULT_CACHE_DIR,
    size: int = DEFAULT_GRID_SIZE,
    cell_size_m: float = DEFAULT_CELL_SIZE_M,
) -> DEMCacheEntry:
    """Return a real GLO-30 grid centered on a coordinate, using the local crop cache."""
    latitude, longitude, size, cell_size_m = _validate_request(
        latitude, longitude, size, cell_size_m
    )
    key = _cache_key(latitude, longitude, size, cell_size_m)
    dataset_id = f"copernicus_glo30_{key}"
    cache_root = Path(cache_dir).expanduser()
    cache_root.mkdir(parents=True, exist_ok=True)
    cache_entry_dir = cache_root / dataset_id
    prefix = cache_entry_dir / "dem"

    metadata = _read_cache(cache_entry_dir, key, size) if cache_entry_dir.exists() else None
    if metadata is not None:
        return DEMCacheEntry(dataset_id, prefix, metadata, True)

    grid, source_metadata = _fetch_copernicus_grid(
        latitude, longitude, size, cell_size_m
    )
    if grid.shape != (size, size):
        raise CopernicusDEMError(
            f"Elevation provider returned {grid.shape}; expected {(size, size)}."
        )
    if not np.all(np.isfinite(grid)) or np.any(grid == NODATA):
        raise CoverageUnavailableError(
            "The fetched elevation grid contains missing values; it was not cached."
        )

    min_elevation = float(np.min(grid))
    max_elevation = float(np.max(grid))
    metadata = {
        "cache_schema_version": CACHE_SCHEMA_VERSION,
        "cache_key": key,
        "dataset_id": dataset_id,
        "source": SOURCE_NAME,
        "source_id": SOURCE_ID,
        "source_description": SOURCE_DESCRIPTION,
        "source_resolution": SOURCE_RESOLUTION,
        "license": "Copernicus DEM public data; see the linked product terms.",
        "license_url": SOURCE_LICENSE_URL,
        "latitude": latitude,
        "longitude": longitude,
        "rows": size,
        "cols": size,
        "cell_size_m": cell_size_m,
        "nodata": float(NODATA),
        "min_elevation_m": min_elevation,
        "max_elevation_m": max_elevation,
        "fetched_at_utc": datetime.now(timezone.utc).isoformat(),
        **source_metadata,
    }

    temporary_dir = Path(tempfile.mkdtemp(prefix=f".{dataset_id}.", dir=cache_root))
    try:
        temporary_prefix = temporary_dir / "dem"
        np.asarray(grid, dtype="<f4").tofile(temporary_prefix.with_suffix(".bin"))
        temporary_prefix.with_suffix(".meta").write_text(
            f"rows={size}\n"
            f"cols={size}\n"
            f"cellsize={cell_size_m:.2f}\n"
            f"nodata={float(NODATA):.1f}\n"
            f"min_elev={min_elevation:.2f}\n"
            f"max_elev={max_elevation:.2f}\n",
            encoding="ascii",
        )
        (temporary_dir / "provenance.json").write_text(
            json.dumps(metadata, indent=2, sort_keys=True) + "\n",
            encoding="utf-8",
        )

        if cache_entry_dir.exists():
            shutil.rmtree(cache_entry_dir)
        os.replace(temporary_dir, cache_entry_dir)
    except OSError as exc:
        raise CopernicusDEMError(f"Could not write DEM cache at {cache_entry_dir}: {exc}") from exc
    finally:
        if temporary_dir.exists():
            shutil.rmtree(temporary_dir)

    return DEMCacheEntry(dataset_id, prefix, metadata, False)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lat", type=float, required=True, help="Latitude in decimal degrees")
    parser.add_argument("--lon", type=float, required=True, help="Longitude in decimal degrees")
    parser.add_argument("--size", type=int, default=DEFAULT_GRID_SIZE)
    parser.add_argument("--cell-size", type=float, default=DEFAULT_CELL_SIZE_M, dest="cell_size")
    parser.add_argument("--cache-dir", type=Path, default=DEFAULT_CACHE_DIR)
    args = parser.parse_args()

    try:
        entry = get_or_fetch_dem(
            args.lat,
            args.lon,
            cache_dir=args.cache_dir,
            size=args.size,
            cell_size_m=args.cell_size,
        )
    except CopernicusDEMError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2

    print(f"Dataset: {entry.dataset_id}")
    print(f"Source: {entry.metadata['source']} - {entry.metadata['source_description']}")
    print(
        f"Location: {entry.metadata['latitude']:.6f}, "
        f"{entry.metadata['longitude']:.6f}"
    )
    print(
        f"Grid: {entry.metadata['rows']}x{entry.metadata['cols']} at "
        f"{entry.metadata['cell_size_m']:.1f} m; "
        f"elevation {entry.metadata['min_elevation_m']:.1f} to "
        f"{entry.metadata['max_elevation_m']:.1f} m"
    )
    print(f"Projection: {entry.metadata['projection']}")
    print(f"Source tiles: {', '.join(entry.metadata['source_tiles'])}")
    print(f"Cache: {'hit' if entry.cache_hit else 'created'} at {entry.prefix}")
    print(f"Provenance: {entry.prefix.parent / 'provenance.json'}")
    print(f"Attribution: {entry.metadata['license_url']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

"""Local API for real Copernicus location data and measured CPU benchmarks."""

from __future__ import annotations

import csv
import json
import math
import os
from pathlib import Path
import platform
import re

import numpy as np
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from python.native_comparison import (
    NativeComparisonError,
    compare_native_implementations,
)
from python.copernicus_dem import (
    DEFAULT_CACHE_DIR,
    SOURCE_DESCRIPTION,
    SOURCE_LICENSE_URL,
    SOURCE_NAME,
    SOURCE_RESOLUTION,
    CopernicusDEMError,
    CoverageUnavailableError,
    get_or_fetch_dem,
)


BASE_DIR = Path(__file__).resolve().parents[1]
DATA_DIR = BASE_DIR / "data" / "processed"
BENCHMARK_FILE = BASE_DIR / "results" / "benchmarks" / "cpu_benchmarks.csv"
MPI_BENCHMARK_FILE = BASE_DIR / "results" / "benchmarks" / "mpi_benchmarks.csv"
GPU_BENCHMARK_FILE = BASE_DIR / "results" / "benchmarks" / "gpu_hillshade.csv"
GPU_PROVENANCE_FILE = BASE_DIR / "results" / "benchmarks" / "gpu_hillshade_provenance.json"

PRESETS = [
    {
        "id": "kodagu",
        "name": "Kodagu (Western Ghats)",
        "region": "Karnataka, India",
        "lat": 12.35,
        "lon": 75.75,
        "description": "Mountain terrain in the Western Ghats.",
    },
    {
        "id": "everest",
        "name": "Mount Everest",
        "region": "Himalayas, Nepal / Tibet",
        "lat": 27.9881,
        "lon": 86.925,
        "description": "High-relief Himalayan terrain.",
    },
    {
        "id": "grand_canyon",
        "name": "Grand Canyon",
        "region": "Arizona, USA",
        "lat": 36.0544,
        "lon": -112.1401,
        "description": "Canyon and plateau terrain.",
    },
    {
        "id": "alps",
        "name": "Matterhorn",
        "region": "Pennine Alps, Switzerland / Italy",
        "lat": 45.9765,
        "lon": 7.6586,
        "description": "Alpine mountain terrain.",
    },
    {
        "id": "kedarnath",
        "name": "Kedarnath Valley",
        "region": "Uttarakhand, India",
        "lat": 30.7352,
        "lon": 79.0669,
        "description": "High-altitude Himalayan valley.",
    },
    {
        "id": "fuji",
        "name": "Mount Fuji",
        "region": "Honshu, Japan",
        "lat": 35.3606,
        "lon": 138.7274,
        "description": "Volcanic mountain terrain.",
    },
]

app = FastAPI(title="Parallel Terrain Lab")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


class LocationResolveRequest(BaseModel):
    lat: float = Field(ge=-90.0, le=90.0)
    lon: float = Field(ge=-180.0, le=180.0)
    name: str | None = Field(default=None, max_length=100)


class NativeComparisonRequest(BaseModel):
    workload: str = Field(pattern="^(hillshade|viewshed|flood)$")
    rows: int = Field(ge=2, le=512)
    cols: int = Field(ge=2, le=512)
    cell_size_m: float = Field(gt=0)
    elevations: list[float] = Field(min_length=4, max_length=262144)
    threads: int = Field(ge=1, le=32)
    azimuth: float = Field(default=315, ge=0, le=360)
    altitude: float = Field(default=45, ge=10, le=90)
    hazard_threshold: float = Field(default=35, ge=0, le=90)
    observer_row: int = Field(default=0, ge=0, le=511)
    observer_col: int = Field(default=0, ge=0, le=511)
    eye_height: float = Field(default=15, ge=0, le=1000)
    max_radius: float = Field(default=75, gt=0, le=512)
    water_rise: float = Field(default=10, ge=1, le=50)
    seed_row: int = Field(default=0, ge=0, le=511)
    seed_col: int = Field(default=0, ge=0, le=511)


def _read_dem(prefix: Path) -> tuple[np.ndarray, dict[str, float]]:
    metadata_path = prefix.with_suffix(".meta")
    binary_path = prefix.with_suffix(".bin")
    if not metadata_path.is_file() or not binary_path.is_file():
        raise HTTPException(status_code=404, detail="DEM dataset is not available.")

    metadata: dict[str, float] = {}
    try:
        for line in metadata_path.read_text(encoding="ascii").splitlines():
            key, separator, value = line.partition("=")
            if separator:
                metadata[key.strip()] = float(value.strip())
        rows = int(metadata["rows"])
        cols = int(metadata["cols"])
        expected_bytes = rows * cols * np.dtype("<f4").itemsize
        if rows < 1 or cols < 1 or binary_path.stat().st_size != expected_bytes:
            raise ValueError("DEM dimensions do not match the binary data.")
        grid = np.fromfile(binary_path, dtype="<f4").reshape((rows, cols))
    except (OSError, KeyError, ValueError) as exc:
        raise HTTPException(status_code=500, detail=f"Could not read DEM dataset: {exc}") from exc
    return grid, metadata


def _dataset_prefix(dataset: str) -> Path:
    if dataset == "kodagu_512x512":
        return DATA_DIR / dataset
    if re.fullmatch(r"copernicus_glo30_[0-9a-f]{24}", dataset):
        prefix = DEFAULT_CACHE_DIR / dataset / "dem"
        manifest_path = prefix.parent / "provenance.json"
        if not manifest_path.is_file():
            raise HTTPException(status_code=404, detail="Cached DEM dataset was not found.")
        return prefix
    raise HTTPException(status_code=404, detail="Unknown DEM dataset.")


def _matching_preset(name: str | None) -> dict[str, object] | None:
    if not name:
        return None
    normalized_name = name.strip().casefold()
    return next(
        (
            preset for preset in PRESETS
            if normalized_name in {
                str(preset["id"]).casefold(),
                str(preset["name"]).casefold(),
            }
        ),
        None,
    )


@app.get("/api/status")
def get_system_status() -> dict[str, object]:
    return {
        "status": "online",
        "device_name": platform.node() or "Local computer",
        "processor": platform.processor() or platform.machine(),
        "logical_processors": os.cpu_count() or 1,
        "parallel_engine": "Local C/OpenMP CPU workloads",
        "gpu_compute": "Not used by this demo",
    }


@app.get("/api/presets")
def get_globe_presets() -> list[dict[str, object]]:
    return PRESETS


@app.post("/api/location/resolve")
def resolve_globe_location(request: LocationResolveRequest) -> dict[str, object]:
    try:
        entry = get_or_fetch_dem(request.lat, request.lon)
    except CoverageUnavailableError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except CopernicusDEMError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    grid, _ = _read_dem(entry.prefix)
    metadata = entry.metadata
    highest = np.unravel_index(int(np.argmax(grid)), grid.shape)
    lowest = np.unravel_index(int(np.argmin(grid)), grid.shape)
    preset = _matching_preset(request.name)
    latitude_direction = "N" if request.lat >= 0 else "S"
    longitude_direction = "E" if request.lon >= 0 else "W"
    coordinate_name = (
        f"{abs(request.lat):.3f} degrees {latitude_direction}, "
        f"{abs(request.lon):.3f} degrees {longitude_direction}"
    )

    return {
        "id": entry.dataset_id,
        "name": str(preset["name"]) if preset else f"Selected location ({coordinate_name})",
        "region": str(preset["region"]) if preset else "Selected coordinates",
        "lat": request.lat,
        "lon": request.lon,
        "biome": "Copernicus GLO-30 digital surface model",
        "elev_min": round(float(metadata["min_elevation_m"]), 1),
        "elev_max": round(float(metadata["max_elevation_m"]), 1),
        "rows": int(metadata["rows"]),
        "cols": int(metadata["cols"]),
        "highest_cell": [int(highest[0]), int(highest[1])],
        "lowest_cell": [int(lowest[0]), int(lowest[1])],
        "dataset": entry.dataset_id,
        "is_real_copernicus": True,
        "satellite_provenance": SOURCE_NAME,
        "source_description": SOURCE_DESCRIPTION,
        "source_resolution": SOURCE_RESOLUTION,
        "cell_size_m": float(metadata["cell_size_m"]),
        "projection": metadata["projection"],
        "source_tiles": metadata["source_tiles"],
        "coverage_fraction": float(metadata["coverage_fraction"]),
        "license_url": SOURCE_LICENSE_URL,
        "cache_hit": entry.cache_hit,
        "grid": grid.ravel().tolist(),
    }


@app.get("/api/dem/heightmap")
def get_dem_heightmap(
    dataset: str = Query(min_length=1, max_length=80),
    subsample: int = Query(default=1, ge=1, le=32),
) -> dict[str, object]:
    grid, metadata = _read_dem(_dataset_prefix(dataset))
    sampled = grid[::subsample, ::subsample]
    return {
        "dataset": dataset,
        "rows": int(sampled.shape[0]),
        "cols": int(sampled.shape[1]),
        "min_elev": float(np.min(sampled)),
        "max_elev": float(np.max(sampled)),
        "cellsize": float(metadata.get("cellsize", 30.0)) * subsample,
        "elevations": sampled.ravel().tolist(),
    }


@app.get("/api/benchmarks")
def get_benchmarks() -> dict[str, list[dict[str, object]]]:
    if not BENCHMARK_FILE.is_file():
        return {"benchmark_summary": []}

    try:
        with BENCHMARK_FILE.open("r", newline="", encoding="utf-8") as file:
            records = []
            for row in csv.DictReader(file):
                records.append({
                    "workload": row["workload"],
                    "size": row["size"],
                    "implementation": row["implementation"],
                    "threads": int(row["threads"]),
                    "schedule": row["schedule"],
                    "time_ms": float(row["time_ms"]),
                    "speedup": float(row["speedup"]),
                    "verified": row["verified"],
                    "max_abs_diff": float(row["max_abs_diff"]),
                    "mismatches": int(row["mismatches"]),
                })
    except (OSError, KeyError, ValueError) as exc:
        raise HTTPException(status_code=500, detail=f"Could not read CPU benchmark results: {exc}") from exc
    return {"benchmark_summary": records}


@app.get("/api/mpi-benchmarks")
def get_mpi_benchmarks() -> dict[str, list[dict[str, object]]]:
    if not MPI_BENCHMARK_FILE.is_file():
        return {"benchmark_summary": []}

    try:
        with MPI_BENCHMARK_FILE.open("r", newline="", encoding="utf-8") as file:
            records = []
            for row in csv.DictReader(file):
                records.append({
                    "workload": row["workload"],
                    "size": row["size"],
                    "implementation": row["implementation"],
                    "ranks": int(row["ranks"]),
                    "serial_ms": float(row["serial_ms"]),
                    "mpi_ms": float(row["mpi_ms"]),
                    "speedup": float(row["speedup"]),
                    "verified": row["verified"],
                    "max_abs_diff": float(row["max_abs_diff"]),
                    "mismatches": int(row["mismatches"]),
                })
    except (OSError, KeyError, ValueError) as exc:
        raise HTTPException(status_code=500, detail=f"Could not read MPI benchmark results: {exc}") from exc
    return {"benchmark_summary": records}


@app.post("/api/terrain/compare")
def compare_selected_terrain(request: NativeComparisonRequest) -> dict[str, object]:
    if len(request.elevations) != request.rows * request.cols:
        raise HTTPException(
            status_code=422,
            detail="Elevation count must match the selected terrain grid dimensions.",
        )
    if not math.isfinite(request.cell_size_m) or not all(
        math.isfinite(value) for value in request.elevations
    ):
        raise HTTPException(
            status_code=422,
            detail="Terrain values and cell size must be finite numbers.",
        )
    if request.workload == "viewshed" and (
        request.observer_row >= request.rows or request.observer_col >= request.cols
    ):
        raise HTTPException(
            status_code=422,
            detail="Viewshed observer must be inside the selected terrain grid.",
        )
    if request.workload == "flood" and (
        request.seed_row >= request.rows or request.seed_col >= request.cols
    ):
        raise HTTPException(
            status_code=422,
            detail="Flood seed must be inside the selected terrain grid.",
        )

    params: dict[str, float | int] = {
        "azimuth": request.azimuth,
        "altitude": request.altitude,
        "hazard_threshold": request.hazard_threshold,
        "observer_row": request.observer_row,
        "observer_col": request.observer_col,
        "eye_height": request.eye_height,
        "max_radius": request.max_radius,
        "water_rise": request.water_rise,
        "seed_row": request.seed_row,
        "seed_col": request.seed_col,
    }
    try:
        return compare_native_implementations(
            request.workload,
            request.elevations,
            request.rows,
            request.cols,
            request.cell_size_m,
            params,
            request.threads,
        )
    except NativeComparisonError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.get("/api/gpu-benchmarks")
def get_gpu_benchmarks() -> dict[str, object]:
    if not GPU_BENCHMARK_FILE.is_file():
        return {"benchmark_summary": [], "provenance": None}

    try:
        with GPU_BENCHMARK_FILE.open("r", newline="", encoding="utf-8") as file:
            records = []
            for row in csv.DictReader(file):
                records.append({
                    "timestamp_utc": row["timestamp_utc"],
                    "gpu_name": row["gpu_name"],
                    "compute_capability": float(row["compute_capability"]),
                    "gpu_memory": row["gpu_memory"],
                    "driver_version": row["driver_version"],
                    "cuda_compiler": row["cuda_compiler"],
                    "openacc_compiler": row["openacc_compiler"],
                    "grid": row["grid"],
                    "cell_size_m": float(row["cell_size_m"]),
                    "implementation": row["implementation"],
                    "variant": row["variant"],
                    "block_side": int(row["block_side"]) if row["block_side"] else None,
                    "repetitions": int(row["repetitions"]),
                    "serial_ms": float(row["serial_ms"]),
                    "kernel_ms": float(row["kernel_ms"]),
                    "h2d_ms": float(row["h2d_ms"]),
                    "d2h_ms": float(row["d2h_ms"]),
                    "compute_transfer_ms": float(row["compute_transfer_ms"]),
                    "kernel_speedup": float(row["kernel_speedup"]),
                    "compute_transfer_speedup": float(row["compute_transfer_speedup"]),
                    "max_abs_diff": float(row["max_abs_diff"]),
                    "mismatched_cells": int(row["mismatched_cells"]),
                    "tolerance": float(row["tolerance"]),
                    "verified": row["verified"],
                })
        provenance = None
        if GPU_PROVENANCE_FILE.is_file():
            with GPU_PROVENANCE_FILE.open("r", encoding="utf-8") as file:
                provenance = json.load(file)
            if not isinstance(provenance, dict):
                raise ValueError("GPU provenance must be a JSON object.")
    except (OSError, KeyError, ValueError, json.JSONDecodeError) as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Could not read cloud GPU benchmark results: {exc}",
        ) from exc
    return {"benchmark_summary": records, "provenance": provenance}


TEXTURE_DIR = BASE_DIR / "web" / "static" / "textures"
if TEXTURE_DIR.is_dir():
    app.mount("/textures", StaticFiles(directory=TEXTURE_DIR), name="textures")

FRONTEND_DIST = BASE_DIR / "frontend" / "dist"
if FRONTEND_DIST.is_dir():
    app.mount("/", StaticFiles(directory=FRONTEND_DIST, html=True), name="frontend")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8000)

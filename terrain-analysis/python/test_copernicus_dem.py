"""Offline tests for the Copernicus DEM cache and coordinate handling."""

import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import numpy as np

import copernicus_dem


class CopernicusDEMTests(unittest.TestCase):
    def test_tile_names_cover_hemispheres_and_dateline(self) -> None:
        self.assertEqual(
            copernicus_dem._tile_id(12.35, 75.75),
            "Copernicus_DSM_COG_10_N12_00_E075_00_DEM",
        )
        self.assertEqual(
            copernicus_dem._tile_id(-0.2, -0.2),
            "Copernicus_DSM_COG_10_S01_00_W001_00_DEM",
        )
        self.assertEqual(
            copernicus_dem._tile_id(0.0, -180.0),
            "Copernicus_DSM_COG_10_N00_00_W180_00_DEM",
        )

    def test_cache_hit_reuses_the_saved_c_grid(self) -> None:
        grid = np.arange(64, dtype=np.float32).reshape((8, 8))
        provider_metadata = {
            "projection": "EPSG:32643",
            "source_tiles": ["tile-id"],
            "coverage_fraction": 1.0,
        }
        with tempfile.TemporaryDirectory() as temporary_directory:
            with patch.object(
                copernicus_dem,
                "_fetch_copernicus_grid",
                return_value=(grid, provider_metadata),
            ) as fetch:
                first = copernicus_dem.get_or_fetch_dem(
                    12.35, 75.75, cache_dir=temporary_directory, size=8
                )
                second = copernicus_dem.get_or_fetch_dem(
                    12.35, 75.75, cache_dir=temporary_directory, size=8
                )

            self.assertFalse(first.cache_hit)
            self.assertTrue(second.cache_hit)
            self.assertEqual(first.dataset_id, second.dataset_id)
            self.assertEqual(fetch.call_count, 1)
            saved = np.fromfile(second.prefix.with_suffix(".bin"), dtype="<f4")
            np.testing.assert_array_equal(saved.reshape((8, 8)), grid)
            manifest = json.loads(
                (second.prefix.parent / "provenance.json").read_text(encoding="utf-8")
            )
            self.assertEqual(manifest["source"], copernicus_dem.SOURCE_NAME)
            self.assertEqual(manifest["source_tiles"], ["tile-id"])

    def test_failed_coverage_does_not_create_cache_entry(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            with patch.object(
                copernicus_dem,
                "_fetch_copernicus_grid",
                side_effect=copernicus_dem.CoverageUnavailableError("no tile"),
            ):
                with self.assertRaises(copernicus_dem.CoverageUnavailableError):
                    copernicus_dem.get_or_fetch_dem(
                        0.0, 0.0, cache_dir=temporary_directory, size=8
                    )
            self.assertEqual(list(Path(temporary_directory).iterdir()), [])

    def test_rejects_coordinates_outside_documented_north_limit(self) -> None:
        with self.assertRaisesRegex(
            copernicus_dem.CoverageUnavailableError, "north of 84 degrees"
        ):
            copernicus_dem.get_or_fetch_dem(
                85.0, 0.0, cache_dir=tempfile.gettempdir(), size=8
            )


if __name__ == "__main__":
    unittest.main()

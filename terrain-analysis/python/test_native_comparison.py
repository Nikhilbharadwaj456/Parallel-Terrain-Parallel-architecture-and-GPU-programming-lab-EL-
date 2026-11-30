import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from native_comparison import compare_native_implementations

PROJECT_DIR = Path(__file__).resolve().parents[1]
if str(PROJECT_DIR) not in sys.path:
    sys.path.insert(0, str(PROJECT_DIR))

from web.server import app


class NativeComparisonTests(unittest.TestCase):
    def setUp(self) -> None:
        self.rows = 16
        self.cols = 16
        self.grid = [
            float((row * 3 + col * 5) % 23)
            for row in range(self.rows)
            for col in range(self.cols)
        ]
        self.params = {
            "azimuth": 315,
            "altitude": 45,
            "hazard_threshold": 15,
            "observer_row": 8,
            "observer_col": 8,
            "eye_height": 15,
            "max_radius": 7,
            "water_rise": 10,
            "seed_row": 0,
            "seed_col": 0,
        }

    def compare_workload(self, workload: str) -> dict[str, object]:
        return compare_native_implementations(
            workload,
            self.grid,
            self.rows,
            self.cols,
            30.0,
            self.params,
            2,
        )

    def test_hillshade_uses_selected_lighting_and_verifies_all_outputs(self) -> None:
        result = self.compare_workload("hillshade")

        self.assertTrue(result["verified"])
        self.assertEqual(result["mismatches"], 0)
        self.assertEqual(result["serial_metrics"], result["openmp_metrics"])
        self.assertEqual(result["repetitions"], 3)
        self.assertGreater(result["serial_time_ms"], 0)
        self.assertGreater(result["openmp_time_ms"], 0)

    def test_viewshed_runs_same_observer_parameters_on_both_paths(self) -> None:
        result = self.compare_workload("viewshed")

        self.assertTrue(result["verified"])
        self.assertEqual(result["mismatches"], 0)
        self.assertEqual(result["serial_metrics"], result["openmp_metrics"])

    def test_flood_runs_same_seed_and_water_level_on_both_paths(self) -> None:
        result = self.compare_workload("flood")

        self.assertTrue(result["verified"])
        self.assertEqual(result["mismatches"], 0)
        self.assertEqual(result["serial_metrics"], result["openmp_metrics"])

    def test_rejects_non_finite_elevations(self) -> None:
        invalid_grid = list(self.grid)
        invalid_grid[0] = float("nan")

        with self.assertRaisesRegex(RuntimeError, "grid dimensions or elevation values"):
            compare_native_implementations(
                "hillshade",
                invalid_grid,
                self.rows,
                self.cols,
                30.0,
                self.params,
                2,
            )


class NativeComparisonApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)
        self.base_payload = {
            "workload": "hillshade",
            "rows": 4,
            "cols": 4,
            "cell_size_m": 30.0,
            "elevations": [float(i) for i in range(16)],
            "threads": 2,
        }

    def test_rejects_mismatched_grid_dimensions(self) -> None:
        payload = {**self.base_payload, "rows": 4, "cols": 5}
        response = self.client.post("/api/terrain/compare", json=payload)
        self.assertEqual(response.status_code, 422)
        self.assertIn("Elevation count must match", response.json()["detail"])

    def test_rejects_out_of_grid_viewshed_observer(self) -> None:
        payload = {
            **self.base_payload,
            "workload": "viewshed",
            "observer_row": 4,
            "observer_col": 1,
        }
        response = self.client.post("/api/terrain/compare", json=payload)
        self.assertEqual(response.status_code, 422)
        self.assertIn("Viewshed observer must be inside", response.json()["detail"])

    def test_rejects_out_of_grid_flood_seed(self) -> None:
        payload = {
            **self.base_payload,
            "workload": "flood",
            "seed_row": 1,
            "seed_col": 4,
        }
        response = self.client.post("/api/terrain/compare", json=payload)
        self.assertEqual(response.status_code, 422)
        self.assertIn("Flood seed must be inside", response.json()["detail"])

    def test_missing_compiler_returns_useful_error_without_breaking_app(self) -> None:
        with patch.dict(os.environ, {"CC": "nonexistent-gcc-binary"}):
            response = self.client.post("/api/terrain/compare", json=self.base_payload)
        self.assertEqual(response.status_code, 503)
        self.assertIn("Install GCC with OpenMP support", response.json()["detail"])

        status_response = self.client.get("/api/status")
        self.assertEqual(status_response.status_code, 200)
        self.assertEqual(status_response.json()["status"], "online")


if __name__ == "__main__":
    unittest.main()

"""Focused tests for GPU-output verification helpers."""

import tempfile
import unittest
from pathlib import Path

import numpy as np

from benchmark_gpu import compare_grids, parse_result, read_grid


class CompareGridTests(unittest.TestCase):
    def test_compare_grids_accepts_small_floating_point_differences(self) -> None:
        reference = np.array([[10.0, 20.0]], dtype=np.float32)
        candidate = np.array([[10.02, 20.0]], dtype=np.float32)

        maximum, mismatches = compare_grids(reference, candidate, tolerance=0.05)

        self.assertAlmostEqual(maximum, 0.02, places=5)
        self.assertEqual(mismatches, 0)

    def test_compare_grids_counts_values_outside_tolerance(self) -> None:
        reference = np.array([[10.0, 20.0]], dtype=np.float32)
        candidate = np.array([[10.0, 20.1]], dtype=np.float32)

        maximum, mismatches = compare_grids(reference, candidate, tolerance=0.05)

        self.assertAlmostEqual(maximum, 0.1, places=5)
        self.assertEqual(mismatches, 1)

    def test_read_grid_rejects_data_length_mismatch(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            prefix = Path(temporary_directory) / "output"
            prefix.with_suffix(".meta").write_text(
                "rows=3\ncols=3\n", encoding="ascii"
            )
            prefix.with_suffix(".bin").write_bytes(np.array([1.0], dtype="<f4").tobytes())

            with self.assertRaisesRegex(RuntimeError, "does not match metadata"):
                read_grid(prefix)

    def test_parse_result_reads_program_measurements(self) -> None:
        values = parse_result(
            "noise\nRESULT workload=hillshade impl=cuda variant=shared block=16 "
            "kernel_ms=0.125000 compute_transfer_ms=0.250000\n"
        )

        self.assertEqual(values["variant"], "shared")
        self.assertEqual(values["block"], "16")
        self.assertEqual(values["kernel_ms"], "0.125000")
        self.assertEqual(values["compute_transfer_ms"], "0.250000")


if __name__ == "__main__":
    unittest.main()

import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import numpy as np

from benchmark_mpi import main, parse_compute_ms, parse_ranks, verify_mpi_outputs


class BenchmarkMpiTests(unittest.TestCase):
    def test_parses_mpi_compute_time_and_ranks(self) -> None:
        sample = (
            "MPI Ranks        : 4\n"
            "[COMPUTE] Completed in 18.425000 ms (Ranks: 4, Throughput: 14.22 Million cells/sec)\n"
        )
        self.assertAlmostEqual(parse_compute_ms(sample), 18.425)
        self.assertEqual(parse_ranks(sample, 1), 4)

    def test_verifies_matching_mpi_and_serial_outputs(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            arr = np.linspace(0.0, 255.0, 64, dtype="<f4")
            for name in ("hillshade", "slope", "aspect"):
                arr.tofile(out / f"{name}_serial.bin")
                arr.tofile(out / f"{name}_mpi.bin")
            verified, max_diff, mismatches = verify_mpi_outputs(out)
            self.assertTrue(verified)
            self.assertEqual(max_diff, 0.0)
            self.assertEqual(mismatches, 0)

    def test_detects_mismatched_mpi_output(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            arr = np.ones(64, dtype="<f4")
            bad = np.ones(64, dtype="<f4")
            bad[10] = 2.5
            for name in ("hillshade", "slope", "aspect"):
                arr.tofile(out / f"{name}_serial.bin")
                (bad if name == "hillshade" else arr).tofile(out / f"{name}_mpi.bin")
            verified, max_diff, mismatches = verify_mpi_outputs(out)
            self.assertFalse(verified)
            self.assertAlmostEqual(max_diff, 1.5)
            self.assertEqual(mismatches, 1)

    def test_optional_mode_succeeds_cleanly_when_mpicc_missing(self) -> None:
        with patch("benchmark_mpi.find_mpi_toolchain", return_value=(None, None)):
            self.assertEqual(main(["--optional"]), 0)
            self.assertEqual(main([]), 1)


if __name__ == "__main__":
    unittest.main()

import unittest

import numpy as np

from hillshade_applied_gpu import hillshade_numba, hillshade_pytorch


class AppliedGpuHillshadeTests(unittest.TestCase):
    def test_pytorch_and_numba_hillshade_match_and_replicate_edges(self) -> None:
        grid = np.array(
            [
                [100.0, 102.0, 105.0, 108.0],
                [101.0, 104.0, 109.0, 112.0],
                [103.0, 107.0, 114.0, 118.0],
                [106.0, 111.0, 119.0, 125.0],
            ],
            dtype=np.float32,
        )
        hs_pt, device_used, elapsed_ms = hillshade_pytorch(grid, cellsize=30.0, device_name="cpu")
        hs_nb, nb_device, nb_ms = hillshade_numba(grid, cellsize=30.0)
        self.assertEqual(device_used, "cpu")
        self.assertEqual(nb_device, "numba-cpu-parallel")
        self.assertGreater(elapsed_ms, 0.0)
        self.assertGreater(nb_ms, 0.0)
        self.assertEqual(hs_pt.shape, grid.shape)
        self.assertTrue(np.all((hs_pt >= 0.0) & (hs_pt <= 255.0)))
        self.assertAlmostEqual(float(hs_pt[0, 0]), float(hs_pt[1, 1]), places=5)
        self.assertAlmostEqual(float(hs_pt[3, 3]), float(hs_pt[2, 2]), places=5)
        self.assertTrue(np.allclose(hs_pt, hs_nb, atol=1e-4))


if __name__ == "__main__":
    unittest.main()

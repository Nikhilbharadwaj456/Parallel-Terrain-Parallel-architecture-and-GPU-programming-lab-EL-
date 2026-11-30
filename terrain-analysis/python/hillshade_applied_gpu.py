"""Applied GPU / Tensor Hillshade (Unit V: PyTorch & optional Numba CUDA).

Runs the project's Horn 3x3 hillshade formula using vectorized PyTorch tensor
operations (selecting CUDA GPU, Apple MPS, or CPU automatically) and verifies
the output cell-by-cell against the Serial C reference binary.
"""

from __future__ import annotations

import argparse
import math
from pathlib import Path
import time

import numpy as np


PROJECT_DIR = Path(__file__).resolve().parents[1]
DATA_DIR = PROJECT_DIR / "data" / "processed"
OUTPUTS_DIR = PROJECT_DIR / "results" / "outputs"
TOLERANCE = 1e-3


def load_dem_grid(prefix: Path) -> tuple[np.ndarray, float]:
    meta: dict[str, float] = {}
    for line in prefix.with_suffix(".meta").read_text(encoding="ascii").splitlines():
        key, sep, value = line.partition("=")
        if sep:
            meta[key.strip()] = float(value.strip())
    rows = int(meta["rows"])
    cols = int(meta["cols"])
    cellsize = float(meta["cellsize"])
    grid = np.fromfile(prefix.with_suffix(".bin"), dtype="<f4").reshape((rows, cols))
    return grid, cellsize


def hillshade_pytorch(
    grid: np.ndarray,
    cellsize: float,
    azimuth_deg: float = 315.0,
    altitude_deg: float = 45.0,
    device_name: str | None = None,
) -> tuple[np.ndarray, str, float]:
    import torch
    import torch.nn.functional as F

    if device_name is None:
        if torch.cuda.is_available():
            device_name = "cuda"
        elif getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
            device_name = "mps"
        else:
            device_name = "cpu"

    device = torch.device(device_name)
    dem = torch.from_numpy(grid.astype(np.float32, copy=False)).to(device).unsqueeze(0).unsqueeze(0)

    # Horn 3x3 kernels matching serial/hillshade.c:
    # dzdx = ((c + 2f + i) - (a + 2d + g)) / (8 * cellsize)
    # dzdy = ((g + 2h + i) - (a + 2b + c)) / (8 * cellsize)
    inv_8cs = 1.0 / (8.0 * cellsize)
    kx = torch.tensor(
        [[-1.0, 0.0, 1.0], [-2.0, 0.0, 2.0], [-1.0, 0.0, 1.0]],
        dtype=torch.float32,
        device=device,
    ).view(1, 1, 3, 3) * inv_8cs
    ky = torch.tensor(
        [[-1.0, -2.0, -1.0], [0.0, 0.0, 0.0], [1.0, 2.0, 1.0]],
        dtype=torch.float32,
        device=device,
    ).view(1, 1, 3, 3) * inv_8cs

    zenith_rad = math.radians(90.0 - altitude_deg)
    azimuth_rad = math.radians(azimuth_deg)
    cos_z = math.cos(zenith_rad)
    sin_z = math.sin(zenith_rad)

    if device_name == "cuda":
        torch.cuda.synchronize()
    t0 = time.perf_counter()

    dzdx = F.conv2d(dem, kx, padding=0).squeeze(0).squeeze(0)
    dzdy = F.conv2d(dem, ky, padding=0).squeeze(0).squeeze(0)

    slope_rad = torch.atan(torch.sqrt(dzdx * dzdx + dzdy * dzdy))
    aspect_rad = torch.where(
        (dzdx != 0.0) | (dzdy != 0.0),
        torch.atan2(dzdy, -dzdx),
        torch.zeros_like(dzdx),
    )
    aspect_rad = torch.where(aspect_rad < 0.0, aspect_rad + 2.0 * math.pi, aspect_rad)

    hs_interior = 255.0 * (
        cos_z * torch.cos(slope_rad) + sin_z * torch.sin(slope_rad) * torch.cos(azimuth_rad - aspect_rad)
    )
    hs_interior = torch.clamp(hs_interior, 0.0, 255.0)

    # Replicate interior borders identically to serial/hillshade.c
    hs_padded = F.pad(hs_interior.unsqueeze(0).unsqueeze(0), (1, 1, 1, 1), mode="replicate").squeeze(0).squeeze(0)

    if device_name == "cuda":
        torch.cuda.synchronize()
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    return hs_padded.detach().cpu().numpy().astype(np.float32), device_name, elapsed_ms


def hillshade_numba(
    grid: np.ndarray,
    cellsize: float,
    azimuth_deg: float = 315.0,
    altitude_deg: float = 45.0,
) -> tuple[np.ndarray, str, float]:
    from numba import njit, prange

    rows, cols = grid.shape
    zenith_rad = math.radians(90.0 - altitude_deg)
    azimuth_rad = math.radians(azimuth_deg)
    cos_z = float(math.cos(zenith_rad))
    sin_z = float(math.sin(zenith_rad))
    inv_8cs = float(1.0 / (8.0 * cellsize))

    @njit(parallel=True, fastmath=False)
    def _kernel(dem: np.ndarray, out: np.ndarray) -> None:
        for r in prange(1, rows - 1):
            for c in range(1, cols - 1):
                a = dem[r - 1, c - 1]
                b = dem[r - 1, c]
                c_val = dem[r - 1, c + 1]
                d = dem[r, c - 1]
                f = dem[r, c + 1]
                g = dem[r + 1, c - 1]
                h = dem[r + 1, c]
                i = dem[r + 1, c + 1]

                dzdx = ((c_val + 2.0 * f + i) - (a + 2.0 * d + g)) * inv_8cs
                dzdy = ((g + 2.0 * h + i) - (a + 2.0 * b + c_val)) * inv_8cs
                slope_rad = math.atan(math.sqrt(dzdx * dzdx + dzdy * dzdy))
                aspect_rad = 0.0
                if dzdx != 0.0 or dzdy != 0.0:
                    aspect_rad = math.atan2(dzdy, -dzdx)
                    if aspect_rad < 0.0:
                        aspect_rad += 2.0 * math.pi
                hs = 255.0 * (cos_z * math.cos(slope_rad) + sin_z * math.sin(slope_rad) * math.cos(azimuth_rad - aspect_rad))
                if hs < 0.0:
                    hs = 0.0
                elif hs > 255.0:
                    hs = 255.0
                out[r, c] = hs

        for c in range(cols):
            out[0, c] = out[1, c]
            out[rows - 1, c] = out[rows - 2, c]
        for r in range(rows):
            out[r, 0] = out[r, 1]
            out[r, cols - 1] = out[r, cols - 2]

    dem_f32 = grid.astype(np.float32, copy=False)
    out = np.zeros((rows, cols), dtype=np.float32)
    # Warm up JIT compilation before timing compute
    _kernel(dem_f32, out)
    t0 = time.perf_counter()
    _kernel(dem_f32, out)
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    return out, "numba-cpu-parallel", elapsed_ms


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run PyTorch/Numba applied hillshade and verify against serial C.")
    parser.add_argument("--size", default="512x512", choices=["512x512", "1024x1024", "2048x2048"])
    parser.add_argument("--device", default=None, help="Force PyTorch device: cpu, cuda, or mps")
    parser.add_argument("--backend", default="both", choices=["pytorch", "numba", "both"])
    args = parser.parse_args(argv)

    dem_prefix = DATA_DIR / f"kodagu_{args.size}"
    grid, cellsize = load_dem_grid(dem_prefix)
    serial_bin = OUTPUTS_DIR / "hillshade_serial.bin"
    serial_ref = np.fromfile(serial_bin, dtype="<f4") if serial_bin.is_file() else None

    runs: list[tuple[str, np.ndarray, str, float]] = []
    if args.backend in ("pytorch", "both"):
        res, dev, ms = hillshade_pytorch(grid, cellsize, device_name=args.device)
        runs.append(("PyTorch", res, dev, ms))
    if args.backend in ("numba", "both"):
        res, dev, ms = hillshade_numba(grid, cellsize)
        runs.append(("Numba", res, dev, ms))

    all_ok = True
    for label, result, used_device, elapsed_ms in runs:
        if serial_ref is not None and serial_ref.size == result.size:
            diff = np.abs(serial_ref.astype(np.float64) - result.ravel().astype(np.float64))
            max_diff = float(np.max(diff))
            mismatches = int(np.count_nonzero(diff > TOLERANCE))
            status = "PASS" if mismatches == 0 else "FAIL"
            if mismatches != 0:
                all_ok = False
            print(
                f"{label}({used_device}) hillshade {args.size}: {elapsed_ms:.3f} ms  "
                f"verify={status}  max_diff={max_diff:.2e}  mismatches={mismatches}"
            )
        else:
            print(f"{label}({used_device}) hillshade {args.size}: {elapsed_ms:.3f} ms")
    return 0 if all_ok else 1


if __name__ == "__main__":
    raise SystemExit(main())

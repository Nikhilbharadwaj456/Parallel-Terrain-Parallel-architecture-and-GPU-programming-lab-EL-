"""Optional MPI hillshade benchmark and correctness check against serial C."""

from __future__ import annotations

import argparse
import csv
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

import numpy as np


PROJECT_DIR = Path(__file__).resolve().parents[1]
RESULTS_DIR = PROJECT_DIR / "results" / "benchmarks"
OUTPUTS_DIR = PROJECT_DIR / "results" / "outputs"
TOLERANCE = 1e-4
HILLSHADE_OUTPUTS = ("hillshade", "slope", "aspect")


def find_mpi_toolchain() -> tuple[str | None, str | None]:
    mpicc = os.environ.get("MPICC") or shutil.which("mpicc")
    mpiexec = (
        os.environ.get("MPIEXEC")
        or shutil.which("mpiexec")
        or shutil.which("mpirun")
    )
    return mpicc, mpiexec


def parse_compute_ms(stdout: str) -> float:
    match = re.search(r"\[COMPUTE\].*?Completed in\s*([0-9.]+)\s*ms", stdout, re.IGNORECASE | re.DOTALL)
    if not match:
        raise RuntimeError("Program did not report its compute time.")
    return float(match.group(1))


def parse_ranks(stdout: str, fallback: int) -> int:
    match = re.search(r"Ranks:\s*([0-9]+)", stdout)
    return int(match.group(1)) if match else fallback


def verify_mpi_outputs(output_dir: Path, tolerance: float = TOLERANCE) -> tuple[bool, float, int]:
    max_abs_diff = 0.0
    mismatches = 0
    for name in HILLSHADE_OUTPUTS:
        serial_path = output_dir / f"{name}_serial.bin"
        mpi_path = output_dir / f"{name}_mpi.bin"
        if not serial_path.is_file() or not mpi_path.is_file():
            raise FileNotFoundError(f"Missing expected output binary for {name}.")
        serial_arr = np.fromfile(serial_path, dtype="<f4")
        mpi_arr = np.fromfile(mpi_path, dtype="<f4")
        if serial_arr.size != mpi_arr.size:
            raise ValueError(f"Output grid size mismatch for {name}: {serial_arr.size} vs {mpi_arr.size}")
        diff = np.abs(serial_arr.astype(np.float64) - mpi_arr.astype(np.float64))
        max_abs_diff = max(max_abs_diff, float(np.max(diff)))
        mismatches += int(np.count_nonzero(diff > tolerance))
    return mismatches == 0, max_abs_diff, mismatches


def build_mpi_executable(mpicc: str) -> Path:
    suffix = ".exe" if os.name == "nt" else ""
    executable = PROJECT_DIR / "mpi" / f"hillshade_mpi{suffix}"
    source = PROJECT_DIR / "mpi" / "hillshade.c"
    cmd = [
        mpicc,
        "-O3",
        "-std=c11",
        "-D__USE_MINGW_ANSI_STDIO=1" if os.name == "nt" else "-D_POSIX_C_SOURCE=199309L",
        "-I",
        str(PROJECT_DIR / "common"),
        str(source),
        "-o",
        str(executable),
        "-lm",
    ]
    proc = subprocess.run(cmd, cwd=PROJECT_DIR, check=False, capture_output=True, text=True)
    if proc.returncode != 0:
        detail = (proc.stderr or proc.stdout).strip()
        raise RuntimeError(f"Failed to compile MPI hillshade: {detail}")
    return executable


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run optional MPI hillshade benchmark.")
    parser.add_argument("--size", default="512x512", choices=["512x512", "1024x1024", "2048x2048"])
    parser.add_argument("--ranks", type=int, default=4)
    parser.add_argument("--optional", action="store_true", help="Exit 0 if MPI toolchain is unavailable.")
    args = parser.parse_args(argv)

    mpicc, mpiexec = find_mpi_toolchain()
    if not mpicc or not mpiexec:
        msg = (
            "MPI compiler/launcher not found (mpicc and mpiexec/mpirun are required). "
            "MPI is optional; the rest of the app runs without it. "
            "On macOS install Open MPI with `brew install open-mpi`; on Linux install `openmpi-bin libopenmpi-dev`."
        )
        print(msg, file=sys.stderr if not args.optional else sys.stdout)
        return 0 if args.optional else 1

    suffix = ".exe" if os.name == "nt" else ""
    serial_exe = PROJECT_DIR / "serial" / f"hillshade_serial{suffix}"
    if not serial_exe.is_file():
        print("Serial executable not found. Build serial targets first (e.g. make -C terrain-analysis).", file=sys.stderr)
        return 1

    mpi_exe = build_mpi_executable(mpicc)
    dem_prefix = PROJECT_DIR / "data" / "processed" / f"kodagu_{args.size}"
    OUTPUTS_DIR.mkdir(parents=True, exist_ok=True)
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)

    serial_proc = subprocess.run(
        [str(serial_exe), str(dem_prefix), str(OUTPUTS_DIR)],
        cwd=PROJECT_DIR.parent,
        check=True,
        capture_output=True,
        text=True,
    )
    serial_ms = parse_compute_ms(serial_proc.stdout)

    mpi_proc = subprocess.run(
        [mpiexec, "-n", str(args.ranks), str(mpi_exe), str(dem_prefix), str(OUTPUTS_DIR)],
        cwd=PROJECT_DIR.parent,
        check=True,
        capture_output=True,
        text=True,
    )
    mpi_ms = parse_compute_ms(mpi_proc.stdout)
    ranks = parse_ranks(mpi_proc.stdout, args.ranks)

    verified, max_abs_diff, mismatches = verify_mpi_outputs(OUTPUTS_DIR)
    speedup = round(serial_ms / mpi_ms, 3) if mpi_ms > 0 else 0.0

    csv_path = RESULTS_DIR / "mpi_benchmarks.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=[
                "workload",
                "size",
                "implementation",
                "ranks",
                "serial_ms",
                "mpi_ms",
                "speedup",
                "verified",
                "max_abs_diff",
                "mismatches",
            ],
        )
        writer.writeheader()
        writer.writerow({
            "workload": "hillshade",
            "size": args.size,
            "implementation": "mpi",
            "ranks": ranks,
            "serial_ms": round(serial_ms, 6),
            "mpi_ms": round(mpi_ms, 6),
            "speedup": speedup,
            "verified": "PASS" if verified else "FAIL",
            "max_abs_diff": max_abs_diff,
            "mismatches": mismatches,
        })

    print(
        f"hillshade  serial={serial_ms:8.3f} ms  MPI({ranks} ranks)={mpi_ms:8.3f} ms  "
        f"speedup={speedup:6.2f}x  verify={'PASS' if verified else 'FAIL'}  max_diff={max_abs_diff:g}"
    )
    print(f"Saved MPI benchmark results: {csv_path}")
    return 0 if verified else 1


if __name__ == "__main__":
    raise SystemExit(main())

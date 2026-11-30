#!/usr/bin/env python3
"""Benchmark cloud CUDA/OpenACC hillshade runs and verify each against serial."""

import argparse
import csv
import datetime as dt
import os
import re
import shlex
import subprocess
import sys
from pathlib import Path

import numpy as np


ROOT = Path(__file__).resolve().parents[2]
PROJECT = ROOT / "terrain-analysis"
OUTPUT_DIR = PROJECT / "results" / "gpu"
DEFAULT_INPUT = PROJECT / "data" / "processed" / "kodagu_gpu_512"
TOLERANCE_DEFAULT = 0.05


def run_command(command: list[str], cwd: Path = PROJECT) -> str:
    result = subprocess.run(
        command,
        cwd=cwd,
        check=False,
        capture_output=True,
        text=True,
    )
    if result.returncode:
        raise RuntimeError(
            f"Command failed ({result.returncode}): {shlex.join(command)}\n"
            f"{result.stdout}{result.stderr}"
        )
    return result.stdout


def parse_result(output: str) -> dict[str, str]:
    result_line = next(
        (line for line in output.splitlines() if line.startswith("RESULT ")),
        None,
    )
    if result_line is None:
        raise RuntimeError(f"GPU program did not emit a RESULT line:\n{output}")
    return dict(token.split("=", 1) for token in shlex.split(result_line)[1:])


def parse_serial_time(output: str) -> float:
    match = re.search(r"\[COMPUTE\]\s+Completed in\s+([0-9.]+)\s*ms", output)
    if not match:
        raise RuntimeError(f"Could not find serial hillshade time:\n{output}")
    return float(match.group(1))


def read_grid(prefix: Path) -> np.ndarray:
    metadata_path = prefix.with_suffix(".meta")
    binary_path = prefix.with_suffix(".bin")
    if not metadata_path.is_file() or not binary_path.is_file():
        raise RuntimeError(f"Missing output grid files for {prefix}")

    metadata = {}
    for line in metadata_path.read_text(encoding="ascii").splitlines():
        if "=" in line:
            key, value = line.split("=", 1)
            metadata[key] = value
    try:
        rows, cols = int(metadata["rows"]), int(metadata["cols"])
    except (KeyError, ValueError) as exc:
        raise RuntimeError(f"Invalid grid metadata: {metadata_path}") from exc
    if rows < 3 or cols < 3:
        raise RuntimeError(f"Grid dimensions must be at least 3x3: {metadata_path}")

    values = np.fromfile(binary_path, dtype="<f4")
    if values.size != rows * cols:
        raise RuntimeError(
            f"Grid size does not match metadata for {prefix}: "
            f"expected {rows * cols}, got {values.size}"
        )
    return values.reshape((rows, cols))


def read_metadata(prefix: Path) -> dict[str, str]:
    metadata_path = prefix.with_suffix(".meta")
    if not metadata_path.is_file():
        raise RuntimeError(f"Missing grid metadata: {metadata_path}")
    metadata = {}
    for line in metadata_path.read_text(encoding="ascii").splitlines():
        if "=" in line:
            key, value = line.split("=", 1)
            metadata[key] = value
    return metadata


def compare_grids(reference: np.ndarray, candidate: np.ndarray,
                  tolerance: float = TOLERANCE_DEFAULT) -> tuple[float, int]:
    if reference.shape != candidate.shape:
        raise ValueError(f"Grid shape mismatch: {reference.shape} vs {candidate.shape}")
    differences = np.abs(reference - candidate)
    if not np.all(np.isfinite(differences)):
        raise ValueError("Grid comparison encountered non-finite values")
    return float(np.max(differences)), int(np.count_nonzero(differences > tolerance))


def get_gpu_metadata() -> dict[str, str]:
    output = run_command(
        [
            "nvidia-smi",
            "--query-gpu=name,compute_cap,memory.total,driver_version",
            "--format=csv,noheader",
        ],
        cwd=ROOT,
    )
    output_lines = output.splitlines()
    if not output_lines:
        raise RuntimeError("nvidia-smi returned no NVIDIA GPU information")
    first_gpu = next(csv.reader([output_lines[0]], skipinitialspace=True), [])
    if len(first_gpu) != 4:
        raise RuntimeError(f"Unexpected nvidia-smi response: {output}")
    return dict(zip(
        ("gpu_name", "compute_capability", "gpu_memory", "driver_version"),
        first_gpu,
    ))


def compiler_version(command: str, pattern: str) -> str:
    output = run_command([command, "--version"], cwd=ROOT)
    if not output.strip():
        raise RuntimeError(f"{command} returned no compiler version information")
    match = re.search(pattern, output, re.IGNORECASE)
    return match.group(1).strip() if match else output.splitlines()[0].strip()


def run_hillshade(binary: Path, input_prefix: Path, output_prefix: Path,
                  *arguments: str) -> tuple[dict[str, str], str]:
    output_prefix.parent.mkdir(parents=True, exist_ok=True)
    output = run_command(
        [str(binary), str(input_prefix), str(output_prefix), *arguments]
    )
    return parse_result(output), output


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT,
                        help="Input DEM prefix (without .bin/.meta)")
    parser.add_argument("--repetitions", type=int, default=100)
    parser.add_argument("--tolerance", type=float, default=TOLERANCE_DEFAULT)
    args = parser.parse_args()
    if args.repetitions < 1:
        parser.error("--repetitions must be positive")
    if args.tolerance < 0:
        parser.error("--tolerance cannot be negative")

    input_prefix = args.input if args.input.is_absolute() else ROOT / args.input
    if not input_prefix.with_suffix(".bin").is_file() or not input_prefix.with_suffix(".meta").is_file():
        parser.error(f"Missing input DEM files for {input_prefix}")

    gpu = get_gpu_metadata()
    make = os.environ.get("MAKE", "make")
    suffix = ".exe" if os.name == "nt" else ""
    serial_binary = PROJECT / "serial" / f"hillshade_serial{suffix}"
    if not serial_binary.is_file():
        target = f"serial/hillshade_serial{suffix}"
        run_command([make, "-C", str(PROJECT), target], cwd=ROOT)
    if not serial_binary.is_file():
        raise RuntimeError(f"Serial reference executable was not created: {serial_binary}")

    cuda_binary = PROJECT / "cuda" / f"hillshade_cuda{suffix}"
    openacc_binary = PROJECT / "openacc" / f"hillshade_acc{suffix}"
    if not cuda_binary.is_file() or not openacc_binary.is_file():
        raise RuntimeError("Build CUDA and OpenACC first with make gpu GPU_ARCH=<compute-capability>")

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    serial_prefix = OUTPUT_DIR / "hillshade_serial"
    serial_output = run_command([str(serial_binary), str(input_prefix), str(OUTPUT_DIR)])
    serial_ms = parse_serial_time(serial_output)
    reference = read_grid(serial_prefix)
    input_metadata = read_metadata(input_prefix)
    grid_dimensions = f"{input_metadata['rows']}x{input_metadata['cols']}"
    cell_size_m = input_metadata.get("cellsize", "")

    timestamp = dt.datetime.now(dt.timezone.utc).isoformat()
    cuda_flags = compiler_version("nvcc", r"release\s+([^,\s]+)")
    nvc_flags = compiler_version("nvc", r"(\d{4}(?:\.\d+)*)")
    records: list[dict[str, str | int | float]] = []
    records.append({
        "timestamp_utc": timestamp,
        **gpu,
        "cuda_compiler": cuda_flags,
        "openacc_compiler": nvc_flags,
        "grid": grid_dimensions,
        "cell_size_m": cell_size_m,
        "implementation": "serial",
        "variant": "cpu-reference",
        "block_side": "",
        "repetitions": 1,
        "serial_ms": serial_ms,
        "kernel_ms": serial_ms,
        "h2d_ms": 0.0,
        "d2h_ms": 0.0,
        "compute_transfer_ms": serial_ms,
        "kernel_speedup": 1.0,
        "compute_transfer_speedup": 1.0,
        "max_abs_diff": 0.0,
        "mismatched_cells": 0,
        "tolerance": args.tolerance,
        "verified": "REFERENCE",
    })

    configurations = [
        ("global", 8),
        ("global", 16),
        ("global", 32),
        ("shared", 8),
        ("shared", 16),
        ("shared", 32),
    ]
    for variant, block_side in configurations:
        output_prefix = OUTPUT_DIR / f"hillshade_cuda_{variant}_{block_side}"
        result, _ = run_hillshade(
            cuda_binary, input_prefix, output_prefix,
            variant, str(block_side), str(args.repetitions),
        )
        maximum_difference, mismatched_cells = compare_grids(
            reference, read_grid(output_prefix), args.tolerance
        )
        kernel_ms = float(result["kernel_ms"])
        h2d_ms = float(result["h2d_ms"])
        d2h_ms = float(result["d2h_ms"])
        compute_transfer_ms = float(result["compute_transfer_ms"])
        records.append({
            "timestamp_utc": timestamp,
            **gpu,
            "cuda_compiler": cuda_flags,
            "openacc_compiler": nvc_flags,
            "grid": grid_dimensions,
            "cell_size_m": cell_size_m,
            "implementation": "CUDA",
            "variant": variant,
            "block_side": block_side,
            "repetitions": args.repetitions,
            "serial_ms": serial_ms,
            "kernel_ms": kernel_ms,
            "h2d_ms": h2d_ms,
            "d2h_ms": d2h_ms,
            "compute_transfer_ms": compute_transfer_ms,
            "kernel_speedup": serial_ms / kernel_ms if kernel_ms else 0.0,
            "compute_transfer_speedup": (
                serial_ms / compute_transfer_ms if compute_transfer_ms else 0.0
            ),
            "max_abs_diff": maximum_difference,
            "mismatched_cells": mismatched_cells,
            "tolerance": args.tolerance,
            "verified": "PASS" if mismatched_cells == 0 else "FAIL",
        })

    openacc_prefix = OUTPUT_DIR / "hillshade_openacc"
    result, _ = run_hillshade(
        openacc_binary, input_prefix, openacc_prefix, str(args.repetitions)
    )
    maximum_difference, mismatched_cells = compare_grids(
        reference, read_grid(openacc_prefix), args.tolerance
    )
    kernel_ms = float(result["kernel_ms"])
    h2d_ms = float(result["h2d_ms"])
    d2h_ms = float(result["d2h_ms"])
    compute_transfer_ms = float(result["compute_transfer_ms"])
    records.append({
        "timestamp_utc": timestamp,
        **gpu,
        "cuda_compiler": cuda_flags,
        "openacc_compiler": nvc_flags,
        "grid": grid_dimensions,
        "cell_size_m": cell_size_m,
        "implementation": "OpenACC",
        "variant": "parallel-loop",
        "block_side": "",
        "repetitions": args.repetitions,
        "serial_ms": serial_ms,
        "kernel_ms": kernel_ms,
        "h2d_ms": h2d_ms,
        "d2h_ms": d2h_ms,
        "compute_transfer_ms": compute_transfer_ms,
        "kernel_speedup": serial_ms / kernel_ms if kernel_ms else 0.0,
        "compute_transfer_speedup": (
            serial_ms / compute_transfer_ms if compute_transfer_ms else 0.0
        ),
        "max_abs_diff": maximum_difference,
        "mismatched_cells": mismatched_cells,
        "tolerance": args.tolerance,
        "verified": "PASS" if mismatched_cells == 0 else "FAIL",
    })

    csv_path = OUTPUT_DIR / "gpu_hillshade.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as file:
        writer = csv.DictWriter(file, fieldnames=list(records[0]))
        writer.writeheader()
        writer.writerows(records)

    for row in records:
        print(
            f"{row['implementation']:8} {row['variant']:14} "
            f"block={str(row['block_side']):>2} "
            f"kernel={float(row['kernel_ms']):9.4f} ms "
            f"H2D={float(row['h2d_ms']):8.4f} ms "
            f"D2H={float(row['d2h_ms']):8.4f} ms "
            f"compute+transfer={float(row['compute_transfer_ms']):9.4f} ms "
            f"kernel-speedup={float(row['kernel_speedup']):6.2f}x "
            f"compute+transfer-speedup={float(row['compute_transfer_speedup']):6.2f}x "
            f"max-diff={float(row['max_abs_diff']):.6g} "
            f"check={row['verified']}"
        )
    print(f"GPU: {gpu['gpu_name']} ({gpu['compute_capability']}), {gpu['gpu_memory']}")
    print(f"Saved verified measurements: {csv_path}")
    return 0 if all(row["verified"] != "FAIL" for row in records) else 1


if __name__ == "__main__":
    raise SystemExit(main())

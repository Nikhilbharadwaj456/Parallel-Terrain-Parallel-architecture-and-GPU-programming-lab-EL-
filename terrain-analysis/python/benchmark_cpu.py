#!/usr/bin/env python3
"""Run and verify the serial/OpenMP terrain programs."""

import argparse
import csv
import os
import re
import struct
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
PROJECT = ROOT / "terrain-analysis"
OUTPUT_DIR = PROJECT / "results" / "outputs"
RESULTS_DIR = PROJECT / "results" / "benchmarks"


def executable(group: str, workload: str) -> Path:
    suffix = ".exe" if os.name == "nt" else ""
    name = f"{workload}_{'serial' if group == 'serial' else 'openmp'}{suffix}"
    return PROJECT / group / name


def run_program(command: list[str], env: dict[str, str] | None = None) -> str:
    result = subprocess.run(
        command,
        cwd=ROOT,
        env=env,
        check=False,
        capture_output=True,
        text=True,
    )
    if result.returncode:
        raise RuntimeError(
            f"Command failed ({result.returncode}): {' '.join(command)}\n"
            f"{result.stdout}{result.stderr}"
        )
    return result.stdout


def parse_time(output: str, workload: str, implementation: str) -> float:
    if workload == "hillshade" and implementation == "openmp":
        pattern = r"Best Execution Time:\s*([0-9.]+)\s*ms"
    elif workload == "flood":
        pattern = r"\[MODE B: SEEDED PROPAGATION\].*?\(([0-9.]+)\s*ms\)"
    else:
        pattern = r"\[COMPUTE\]\s+(?:Viewshed\s+)?completed in\s*([0-9.]+)\s*ms"
    match = re.search(pattern, output, re.IGNORECASE)
    if not match:
        raise RuntimeError(
            f"Could not find {implementation} {workload} time in program output:\n{output}"
        )
    return float(match.group(1))


def compare_outputs(reference: Path, candidate: Path) -> tuple[bool, float, int]:
    ref_bytes = reference.read_bytes()
    candidate_bytes = candidate.read_bytes()
    if len(ref_bytes) != len(candidate_bytes) or len(ref_bytes) % 4:
        raise RuntimeError(f"Output size mismatch: {reference} vs {candidate}")

    max_diff = 0.0
    mismatches = 0
    for (ref_value,), (candidate_value,) in zip(
        struct.iter_unpack("<f", ref_bytes),
        struct.iter_unpack("<f", candidate_bytes),
    ):
        difference = abs(ref_value - candidate_value)
        max_diff = max(max_diff, difference)
        if difference > 1e-4:
            mismatches += 1
    return mismatches == 0, max_diff, mismatches


def build_commands(workload: str, implementation: str, dataset: Path, threads: int,
                   schedule: str) -> list[str]:
    command = [str(executable(implementation, workload)), str(dataset), str(OUTPUT_DIR)]
    if workload == "hillshade":
        if implementation == "openmp":
            command.extend([schedule, str(threads)])
    elif workload == "viewshed":
        command.extend(["419", "124"])
        if implementation == "serial":
            command.extend(["2.0", "250.0"])
        else:
            command.extend([schedule, str(threads)])
    else:
        command.extend(["10.0", "195", "0"])
        if implementation == "openmp":
            command.append(str(threads))
    return command


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--size", choices=["512x512", "1024x1024", "2048x2048"],
                        default="512x512")
    parser.add_argument("--threads", type=int, default=min(os.cpu_count() or 1, 8))
    parser.add_argument("--schedule", choices=["static", "dynamic", "guided"],
                        default="dynamic")
    args = parser.parse_args()
    if args.threads < 1:
        parser.error("--threads must be at least 1")

    dataset = PROJECT / "data" / "processed" / f"kodagu_{args.size}"
    if not dataset.with_suffix(".bin").is_file() or not dataset.with_suffix(".meta").is_file():
        parser.error(f"Missing DEM files for {args.size}: {dataset}")
    if not all(executable(group, workload).is_file()
               for group in ("serial", "openmp")
               for workload in ("hillshade", "viewshed", "flood")):
        parser.error("Build first with the platform launcher or make -C terrain-analysis")

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    records: list[dict[str, str | int | float]] = []

    for workload in ("hillshade", "viewshed", "flood"):
        output_name = "flood_seeded" if workload == "flood" else workload
        ref_prefix = OUTPUT_DIR / f"{output_name}_serial"
        candidate_prefix = OUTPUT_DIR / f"{output_name}_openmp"
        serial_output = run_program(
            build_commands(workload, "serial", dataset, args.threads, args.schedule)
        )
        serial_ms = parse_time(serial_output, workload, "serial")

        omp_env = os.environ.copy()
        omp_env["OMP_NUM_THREADS"] = str(args.threads)
        omp_env["OMP_SCHEDULE"] = f"{args.schedule},16"
        omp_output = run_program(
            build_commands(workload, "openmp", dataset, args.threads, args.schedule),
            omp_env,
        )
        openmp_ms = parse_time(omp_output, workload, "openmp")

        reference = ref_prefix.with_suffix(".bin")
        candidate = candidate_prefix.with_suffix(".bin")
        passed, max_diff, mismatches = compare_outputs(reference, candidate)
        records.extend([
            {
                "workload": workload,
                "size": args.size,
                "implementation": "serial",
                "threads": 1,
                "schedule": "n/a",
                "time_ms": serial_ms,
                "speedup": 1.0,
                "verified": "reference",
                "max_abs_diff": 0.0,
                "mismatches": 0,
            },
            {
                "workload": workload,
                "size": args.size,
                "implementation": "openmp",
                "threads": args.threads,
                "schedule": args.schedule,
                "time_ms": openmp_ms,
                "speedup": serial_ms / openmp_ms if openmp_ms else 0.0,
                "verified": "PASS" if passed else "FAIL",
                "max_abs_diff": max_diff,
                "mismatches": mismatches,
            },
        ])
        print(
            f"{workload:10} serial={serial_ms:9.3f} ms  "
            f"OpenMP({args.threads}T,{args.schedule})={openmp_ms:9.3f} ms  "
            f"speedup={serial_ms / openmp_ms if openmp_ms else 0.0:6.2f}x  "
            f"verify={'PASS' if passed else 'FAIL'}  max_diff={max_diff:.7g}"
        )
        if not passed:
            print(f"Mismatch count: {mismatches}", file=sys.stderr)

    csv_path = RESULTS_DIR / "cpu_benchmarks.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as file:
        writer = csv.DictWriter(file, fieldnames=list(records[0]))
        writer.writeheader()
        writer.writerows(records)
    print(f"Saved measured results: {csv_path.relative_to(ROOT)}")
    return 0 if all(row["verified"] != "FAIL" for row in records) else 1


if __name__ == "__main__":
    raise SystemExit(main())

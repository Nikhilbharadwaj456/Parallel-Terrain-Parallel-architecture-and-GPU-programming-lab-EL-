"""Run matching local serial and OpenMP C workloads on a submitted terrain grid."""

from __future__ import annotations

import os
from pathlib import Path
import re
import shutil
import statistics
import subprocess
import tempfile
import threading

import numpy as np


PROJECT_DIR = Path(__file__).resolve().parents[1]
COMMON_DIR = PROJECT_DIR / "common"
REPETITIONS = 3
OUTPUTS = {
    "hillshade": ("hillshade", "slope", "aspect"),
    "viewshed": ("viewshed",),
    "flood": ("flood_threshold", "flood_seeded"),
}
_BUILD_LOCK = threading.Lock()
_BUILD_DIRECTORY: tempfile.TemporaryDirectory[str] | None = None
_EXECUTABLES: dict[tuple[str, str, str], Path] = {}


class NativeComparisonError(RuntimeError):
    """Raised when a local native serial/OpenMP comparison cannot complete."""


def _resolve_compiler() -> str:
    configured = os.environ.get("CC")
    if configured:
        return configured
    if os.name != "nt":
        for candidate in ("gcc-16", "gcc-15", "gcc-14", "gcc-13", "gcc-12", "gcc-11"):
            if shutil.which(candidate):
                return candidate
    return "gcc"


def _build_executable(workload: str, implementation: str) -> Path:
    global _BUILD_DIRECTORY

    compiler = _resolve_compiler()
    key = (workload, implementation, compiler)
    with _BUILD_LOCK:
        if key in _EXECUTABLES:
            return _EXECUTABLES[key]

        if _BUILD_DIRECTORY is None:
            _BUILD_DIRECTORY = tempfile.TemporaryDirectory(prefix="terrain-native-")
        suffix = ".exe" if os.name == "nt" else ""
        executable = Path(_BUILD_DIRECTORY.name) / f"{workload}_{implementation}{suffix}"
        source = PROJECT_DIR / implementation / f"{workload}.c"
        command = [
            compiler,
            "-O3",
            "-std=c11",
            "-D__USE_MINGW_ANSI_STDIO=1" if os.name == "nt" else "-D_POSIX_C_SOURCE=199309L",
            "-I",
            str(COMMON_DIR),
        ]
        if implementation == "openmp":
            command.append("-fopenmp")
        command.extend([str(source), "-o", str(executable), "-lm"])

        try:
            result = subprocess.run(
                command,
                cwd=PROJECT_DIR,
                check=False,
                capture_output=True,
                text=True,
                timeout=60,
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise NativeComparisonError(
                "Could not start the local C compiler. Install GCC with OpenMP support "
                "and ensure it is available on PATH."
            ) from exc
        if result.returncode != 0:
            detail = (result.stderr or result.stdout).strip()
            raise NativeComparisonError(
                f"Could not build the {implementation} {workload} executable. "
                f"Check that GCC supports OpenMP. {detail[-1500:]}"
            )

        _EXECUTABLES[key] = executable
        return executable


def _runtime_ms(workload: str, output: str, implementation: str) -> float:
    if workload == "hillshade" and implementation == "openmp":
        pattern = r"Best Execution Time:\s*([0-9.]+)\s*ms"
    elif workload == "flood":
        pattern = (
            r"\[MODE B: SEEDED PROPAGATION\].*?"
            r"\(([0-9.]+)\s*ms\)"
        )
    else:
        pattern = r"\[COMPUTE\].*?completed in\s*([0-9.]+)\s*ms"

    match = re.search(pattern, output, re.IGNORECASE | re.DOTALL)
    if not match:
        raise NativeComparisonError(
            f"The {implementation} {workload} program did not report its compute time."
        )
    elapsed_ms = float(match.group(1))
    if elapsed_ms <= 0:
        raise NativeComparisonError(
            f"The {implementation} {workload} compute time was below timer precision."
        )
    return elapsed_ms


def _command(
    executable: Path,
    workload: str,
    implementation: str,
    input_prefix: Path,
    output_directory: Path,
    params: dict[str, float | int],
    threads: int,
) -> list[str]:
    command = [str(executable), str(input_prefix), str(output_directory)]
    if workload == "hillshade":
        if implementation == "openmp":
            command.extend([
                "static",
                str(threads),
                str(params["azimuth"]),
                str(params["altitude"]),
                "1",
            ])
        else:
            command.extend([str(params["azimuth"]), str(params["altitude"])])
    elif workload == "viewshed":
        common = [
            str(params["observer_row"]),
            str(params["observer_col"]),
        ]
        if implementation == "openmp":
            command.extend([
                *common,
                "static",
                str(threads),
                str(params["eye_height"]),
                "0",
                str(params["max_radius"]),
            ])
        else:
            command.extend([
                *common,
                str(params["eye_height"]),
                str(params["max_radius"]),
                "0",
            ])
    else:
        common = [
            str(params["water_rise"]),
            str(params["seed_row"]),
            str(params["seed_col"]),
        ]
        command.extend(common)
        if implementation == "openmp":
            command.append(str(threads))
    return command


def _read_outputs(
    workload: str,
    implementation: str,
    output_directory: Path,
    rows: int,
    cols: int,
) -> dict[str, np.ndarray]:
    result: dict[str, np.ndarray] = {}
    for output_name in OUTPUTS[workload]:
        path = output_directory / f"{output_name}_{implementation}.bin"
        if not path.is_file():
            raise NativeComparisonError(
                f"The {implementation} {workload} run did not create its expected output."
            )
        values = np.fromfile(path, dtype="<f4")
        if values.size != rows * cols:
            raise NativeComparisonError(
                f"The {implementation} {workload} output has an unexpected grid size."
            )
        result[output_name] = values.reshape((rows, cols))
    return result


def _metrics(
    workload: str,
    outputs: dict[str, np.ndarray],
    params: dict[str, float | int],
    rows: int,
    cols: int,
) -> dict[str, float | int]:
    if workload == "hillshade":
        slopes = outputs["slope"]
        hazard_cells = int(np.count_nonzero(slopes >= float(params["hazard_threshold"])))
        return {
            "mean_slope": round(float(np.mean(slopes)), 1),
            "max_slope": round(float(np.max(slopes)), 1),
            "hazard_cells": hazard_cells,
            "hazard_pct": round(hazard_cells / (rows * cols) * 100, 1),
        }
    if workload == "viewshed":
        visible_cells = int(np.count_nonzero(outputs["viewshed"] > 0.5))
        return {
            "visible_cells": visible_cells,
            "visible_pct": round(visible_cells / (rows * cols) * 100, 1),
        }

    threshold_cells = int(np.count_nonzero(outputs["flood_threshold"] > 0.5))
    connected_cells = int(np.count_nonzero(outputs["flood_seeded"] > 0.5))
    return {
        "threshold_cells": threshold_cells,
        "connected_cells": connected_cells,
        "disconnected_cells": max(0, threshold_cells - connected_cells),
    }


def compare_native_implementations(
    workload: str,
    elevations: list[float],
    rows: int,
    cols: int,
    cell_size_m: float,
    params: dict[str, float | int],
    threads: int,
) -> dict[str, object]:
    """Run both native implementations on identical input and verify every output."""
    grid = np.asarray(elevations, dtype="<f4")
    if grid.size != rows * cols or not np.isfinite(grid).all():
        raise NativeComparisonError("Terrain grid dimensions or elevation values are invalid.")

    minimum = float(np.min(grid))
    maximum = float(np.max(grid))
    serial_outputs: dict[str, np.ndarray]
    openmp_outputs: dict[str, np.ndarray]
    timings: dict[str, float] = {}
    run_outputs: dict[str, dict[str, np.ndarray]] = {}
    environment = os.environ.copy()
    environment["OMP_DYNAMIC"] = "FALSE"
    environment["OMP_NUM_THREADS"] = str(threads)

    with tempfile.TemporaryDirectory(prefix="terrain-comparison-") as work_dir:
        root = Path(work_dir)
        input_prefix = root / "selected_dem"
        input_prefix.with_suffix(".meta").write_text(
            f"rows={rows}\n"
            f"cols={cols}\n"
            f"cellsize={cell_size_m}\n"
            "nodata=-9999\n"
            f"min_elev={minimum}\n"
            f"max_elev={maximum}\n",
            encoding="ascii",
        )
        grid.tofile(input_prefix.with_suffix(".bin"))

        for implementation in ("serial", "openmp"):
            executable = _build_executable(workload, implementation)
            output_directory = root / implementation
            output_directory.mkdir()
            command = _command(
                executable,
                workload,
                implementation,
                input_prefix,
                output_directory,
                params,
                threads,
            )
            samples: list[float] = []
            for _ in range(REPETITIONS):
                try:
                    process = subprocess.run(
                        command,
                        cwd=PROJECT_DIR.parent,
                        env=environment,
                        check=False,
                        capture_output=True,
                        text=True,
                        timeout=30,
                    )
                except (OSError, subprocess.TimeoutExpired) as exc:
                    raise NativeComparisonError(
                        f"The {implementation} {workload} run could not complete."
                    ) from exc
                if process.returncode != 0:
                    detail = (process.stderr or process.stdout).strip()
                    raise NativeComparisonError(
                        f"The {implementation} {workload} run failed. {detail[-1500:]}"
                    )
                samples.append(_runtime_ms(workload, process.stdout, implementation))
            timings[implementation] = round(statistics.median(samples), 6)
            run_outputs[implementation] = _read_outputs(
                workload, implementation, output_directory, rows, cols
            )

    serial_outputs = run_outputs["serial"]
    openmp_outputs = run_outputs["openmp"]
    max_abs_diff = 0.0
    mismatches = 0
    for output_name in OUTPUTS[workload]:
        difference = np.abs(
            serial_outputs[output_name].astype(np.float64)
            - openmp_outputs[output_name].astype(np.float64)
        )
        max_abs_diff = max(max_abs_diff, float(np.max(difference)))
        mismatches += int(np.count_nonzero(difference > 1e-4))

    serial_ms = timings["serial"]
    openmp_ms = timings["openmp"]
    return {
        "workload": workload,
        "rows": rows,
        "cols": cols,
        "threads": threads,
        "repetitions": REPETITIONS,
        "serial_time_ms": serial_ms,
        "openmp_time_ms": openmp_ms,
        "speedup": round(serial_ms / openmp_ms, 3),
        "verified": mismatches == 0,
        "mismatches": mismatches,
        "max_abs_diff": max_abs_diff,
        "serial_metrics": _metrics(workload, serial_outputs, params, rows, cols),
        "openmp_metrics": _metrics(workload, openmp_outputs, params, rows, cols),
        "timing_scope": "Median native C compute time; process startup and file I/O excluded.",
    }

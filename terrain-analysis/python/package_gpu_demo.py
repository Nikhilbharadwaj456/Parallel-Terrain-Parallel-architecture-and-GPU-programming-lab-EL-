#!/usr/bin/env python3
"""Package only the files needed to run the cloud GPU lab in Colab."""

import argparse
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parents[2]
FILES = (
    "terrain-analysis/Makefile",
    "terrain-analysis/common/dem_io.h",
    "terrain-analysis/common/error_check.h",
    "terrain-analysis/common/hillshade_gpu.h",
    "terrain-analysis/common/timer.h",
    "terrain-analysis/cuda/hillshade.cu",
    "terrain-analysis/openacc/hillshade.c",
    "terrain-analysis/serial/hillshade.c",
    "terrain-analysis/python/benchmark_gpu.py",
    "terrain-analysis/python/copernicus_dem.py",
)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output",
        type=Path,
        default=ROOT / "gpu_hillshade_colab.zip",
        help="Output zip path",
    )
    args = parser.parse_args()
    output = args.output if args.output.is_absolute() else ROOT / args.output
    missing = [relative for relative in FILES if not (ROOT / relative).is_file()]
    if missing:
        parser.error(f"Required project files are missing: {', '.join(missing)}")

    output.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(output, "w", compression=ZIP_DEFLATED) as archive:
        for relative in FILES:
            archive.write(ROOT / relative, arcname=relative)
    print(f"Created {output} ({output.stat().st_size:,} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

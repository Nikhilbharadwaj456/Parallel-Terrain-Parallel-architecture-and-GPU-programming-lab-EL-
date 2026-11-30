#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
PROJECT="$ROOT/terrain-analysis"

CC_CMD=${CC:-}
if [ -z "$CC_CMD" ]; then
    for candidate in gcc-16 gcc-15 gcc-14 gcc-13 gcc-12 gcc-11 gcc; do
        if command -v "$candidate" >/dev/null 2>&1; then
            CC_CMD=$candidate
            break
        fi
    done
fi

if [ -z "$CC_CMD" ]; then
    echo "GCC with OpenMP support was not found. Install it with Homebrew (brew install gcc)." >&2
    exit 1
fi

if ! command -v make >/dev/null 2>&1; then
    echo "GNU Make was not found. Install Xcode Command Line Tools or GNU Make." >&2
    exit 1
fi
if ! command -v python3 >/dev/null 2>&1; then
    echo "Python 3 was not found. Install Python 3, then retry." >&2
    exit 1
fi

make -C "$PROJECT" CC="$CC_CMD"
python3 "$PROJECT/python/benchmark_cpu.py" --size 512x512 --threads 4

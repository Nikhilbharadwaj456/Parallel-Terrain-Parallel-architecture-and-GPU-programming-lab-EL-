$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$project = Join-Path $root 'terrain-analysis'

$compiler = Get-Command gcc -ErrorAction SilentlyContinue
if (-not $compiler) {
    throw 'GCC was not found. Install a GCC toolchain with OpenMP support, then retry.'
}

$make = Get-Command mingw32-make -ErrorAction SilentlyContinue
if (-not $make) {
    $make = Get-Command make -ErrorAction SilentlyContinue
}
if (-not $make) {
    throw 'GNU Make was not found. Install mingw32-make, then retry.'
}

$python = Get-Command python -ErrorAction SilentlyContinue
if (-not $python) {
    throw 'Python 3 was not found. Install Python 3, then retry.'
}

& $make.Source -C $project
if ($LASTEXITCODE -ne 0) {
    throw 'The serial/OpenMP build failed.'
}

& $python.Source (Join-Path $project 'python\benchmark_cpu.py') --size 512x512 --threads 4
if ($LASTEXITCODE -ne 0) {
    throw 'The CPU benchmark or correctness check failed.'
}

# Combined Terrain Parallel Lab

The original My and Manish implementation folders are kept unchanged. This folder contains the staged combined project.

## Stage 2: local CPU demonstration

The CPU version compares serial and OpenMP implementations of hillshade, viewshed and seeded flood analysis. It writes actual timings to `terrain-analysis/results/benchmarks/cpu_benchmarks.csv` and checks each OpenMP output against the serial output.

### Windows

Install GCC with OpenMP support, GNU Make (`mingw32-make`), and Python 3. Then run `run_windows.ps1` from PowerShell.

### macOS

Install Homebrew GCC and Python 3. Then run `sh run_macos.sh` from Terminal. Homebrew GCC is needed because the system compiler may not provide OpenMP.

### Manual run

From this folder:

```text
mingw32-make -C terrain-analysis
python terrain-analysis/python/benchmark_cpu.py --size 512x512 --threads 4
```

On macOS, use `make -C terrain-analysis CC=gcc-15` (replace `gcc-15` with the installed Homebrew GCC command) and `python3` for the benchmark script.

The 512, 1024 and 2048 Kodagu grids are included. The launcher uses 512x512 to keep the first run quick; select a larger grid with `--size` for additional experiments.

### Optional: distributed CPU (MPI hillshade)

An optional MPI implementation ([mpi/hillshade.c](./terrain-analysis/mpi/hillshade.c)) decomposes the DEM into row strips across ranks with 1-row halo exchange (`MPI_Scatterv`, `MPI_Sendrecv`, `MPI_Gatherv`) and verifies every output cell against `serial/hillshade`. MPI is **optional**—if `mpicc` / `mpiexec` are not installed, the rest of the project and web app still run normally.

To build and benchmark MPI hillshade (for example on macOS with `brew install open-mpi` or Linux with `openmpi-bin libopenmpi-dev`):

```text
make -C terrain-analysis mpi
python terrain-analysis/python/benchmark_mpi.py --size 512x512 --ranks 4
```

Results are written to `terrain-analysis/results/benchmarks/mpi_benchmarks.csv` and automatically shown in the **Analysis Results** dashboard when present.

## Real location data

The Copernicus provider fetches a 128x128 crop centered on a requested coordinate from public GLO-30 Cloud Optimized GeoTIFF tiles. It reprojects the crop to a local 30 m grid and saves the `.bin` and `.meta` files in the format consumed by the C programs. Only the small crop is cached locally; the full source tile is read remotely.

Install the geospatial dependencies once:

```text
python -m pip install -r terrain-analysis/requirements.txt
```

Then request a location:

```text
python terrain-analysis/python/copernicus_dem.py --lat 12.35 --lon 75.75
```

Use `python3` on macOS. The command prints the dataset prefix and its provenance manifest. Cache files are kept in the user's local application cache, not mixed with the bundled sample data.

Copernicus GLO-30 is a Digital Surface Model, not a bare-earth terrain model; buildings and vegetation may affect elevations. The provider records the source, tile names, resolution and attribution in `provenance.json`. Ocean areas, unreleased tiles, network failures and incomplete crops produce explicit errors; no generated terrain is substituted. The globe uses the provider through the local API. The interactive display calculations run in single-threaded JavaScript; the separately built C/OpenMP workloads produce the measured CPU benchmark results.

## Run the web demonstration

Install the Python dependencies once from the Combined implementation folder:

```text
python -m pip install -r terrain-analysis/requirements.txt
```

In the first terminal, start the API:

```text
python -m uvicorn web.server:app --app-dir terrain-analysis --host 127.0.0.1 --port 8000
```

In a second terminal, start the globe UI:

```text
cd terrain-analysis/frontend
npm ci
npm run dev
```

Open the local address printed by Vite (normally `http://localhost:3000`). Select a point on the globe or enter coordinates; the first request needs internet access to the public Copernicus tiles. Later requests reuse the local crop cache.

If the UI reports that it cannot reach the local terrain API, make sure the API command above is still running on port 8000 as well as Vite on port 3000. The browser sends `/api` requests through Vite to that local API.

The Analysis Results view connects the selected hillshade, viewshed or flood output and its settings to the same workload's recorded local C/OpenMP benchmark (or the live native comparison if you ran one for the current settings). It plots local serial/OpenMP timings and, for hillshade only, separately labeled cloud CUDA/OpenACC compute-plus-transfer timings. Browser calculation time is shown as interactive visualization timing and is not compared directly with native CPU or cloud GPU timings.

### Live serial vs. OpenMP comparison in the UI

In the Terrain Analysis view, the **Compare CPU execution modes** panel runs both native C implementations (`serial` and `openmp`) on the currently selected terrain grid and analysis settings:

1. Select **Hillshade**, **Viewshed**, or **Flood** and adjust its parameters (or click the raster to move the viewshed observer or flood seed).
2. Choose the **OpenMP threads** count and click **Run serial + parallel comparison**.
3. Use **Serial mode** and **Parallel mode (OpenMP)** to switch the comparison result details below. The terrain map itself remains a responsive single-threaded JavaScript preview and is not re-rendered by the native C run. Changing the location, workload, any parameter, or the thread count clears the displayed native comparison so stale results are never shown.

- **Timing scope:** Reports the median native C compute time over 3 repetitions on the exact submitted grid and parameters, excluding process startup and file I/O. Every OpenMP output array is verified cell-by-cell against the serial C reference before reporting speedup.
- **Compiler & OpenMP requirements:** Requires a local C compiler with OpenMP support on `PATH` (GCC on Windows/Linux, or Homebrew GCC on macOS—the backend automatically checks `CC` and `gcc-16` through `gcc-11` before `gcc`). If GCC/OpenMP is missing, the comparison returns an explicit error without affecting the rest of the web app.
- **No NVIDIA hardware required:** The live serial/OpenMP comparison runs entirely on your local CPU. An NVIDIA GPU is not needed on either laptop.

## Stage 5: cloud GPU experiment

The optional GPU lab is a separate Google Colab notebook. It does not require an NVIDIA GPU on either laptop and does not change the local CPU benchmark results. The notebook fetches a real 512x512 Copernicus GLO-30 crop, builds the serial reference, then compares:

- CUDA global-memory and shared-memory tiled hillshade kernels at 8x8, 16x16 and 32x32 blocks.
- An OpenACC `parallel loop collapse(2)` implementation with an explicit data region.

All variants use the project's Horn hillshade formula and replicated-edge behavior. Every output is compared cell by cell with the serial C result (maximum absolute difference 0.05). The cloud CSV records GPU model, compute capability, driver, compiler versions, grid size, block size, kernel-only timing, host/device transfer timings, compute-plus-transfer time, and correctness. That combined time excludes program startup, allocation, host-side setup, and file I/O. OpenACC allocates device buffers before timing transfers and warms five kernel iterations before measuring, matching the CUDA measurement boundaries more closely. These are cloud measurements, not laptop measurements.

From this folder, create the small upload bundle:

```text
python terrain-analysis/python/package_gpu_demo.py
```

Open [gpu_hillshade.ipynb](./terrain-analysis/colab/gpu_hillshade.ipynb) in Google Colab, select a supported NVIDIA GPU runtime, and run its cells in order. Upload the generated `gpu_hillshade_colab.zip` when prompted. Colab installs the NVIDIA HPC SDK compiler for OpenACC and downloads the real DEM crop; both steps need internet access. At the end, download `gpu_hillshade_results.zip`, which contains the measured CSV and Copernicus provenance.

The Kaggle notebook has been run on a Tesla T4. The latest results are saved under `terrain-analysis/results/benchmarks/` and shown separately from local CPU timings in the dashboard. All CUDA and OpenACC variants passed the serial correctness check; the OpenACC transfer timings use the corrected measurement boundaries. Cloud measurements must not be presented as laptop timings.

### Kaggle alternative

If Colab cannot allocate a GPU, use [gpu_hillshade_kaggle.ipynb](./terrain-analysis/colab/gpu_hillshade_kaggle.ipynb). The Kaggle notebook supports NVIDIA compute capability 6.0 or newer (including P100 and T4); actual accelerator availability depends on the Kaggle account and current capacity.

1. Create a private Kaggle Dataset containing `gpu_hillshade_colab.zip`, then create a Kaggle Notebook and import `gpu_hillshade_kaggle.ipynb`.
2. In Notebook settings, enable Internet, select an NVIDIA GPU, and attach the private Dataset as an input.
3. Run notebook cells in order. It reads either the ZIP or Kaggle's extracted project files from `/kaggle/input`, fetches the real DEM crop, installs NVIDIA's OpenACC compiler, and saves `gpu_hillshade_results.zip` under `/kaggle/working`. If the notebook download link is unavailable, download the file from the notebook's output files.

The Kaggle notebook has been run on a Tesla T4 and its outputs passed correctness checks. The upload bundle separates OpenACC allocation from transfer timing and warms five kernel iterations. The dashboard reads `gpu_hillshade.csv` and `gpu_hillshade_provenance.json` from `terrain-analysis/results/benchmarks/`; replace these files with a new results archive to refresh the cloud measurements. If Kaggle cannot install the OpenACC compiler or provide a supported GPU, report that limitation rather than presenting an incomplete CUDA/OpenACC comparison.

### Applied Python GPU / Tensor Hillshade (optional)

An optional Python implementation ([hillshade_applied_gpu.py](./terrain-analysis/python/hillshade_applied_gpu.py)) runs the same Horn 3×3 hillshade stencil using **PyTorch** (`conv2d`, selecting CUDA, Apple MPS, or CPU automatically) and **Numba** (`@njit(parallel=True)`), verifying both outputs cell-by-cell against `results/outputs/hillshade_serial.bin`:

```text
python terrain-analysis/python/hillshade_applied_gpu.py --size 512x512 --backend both
```

## Data

The bundled Kodagu grids remain the offline sample for the CPU benchmark. Arbitrary location analysis uses the verified Copernicus GLO-30 provider and requires internet access on the first fetch.

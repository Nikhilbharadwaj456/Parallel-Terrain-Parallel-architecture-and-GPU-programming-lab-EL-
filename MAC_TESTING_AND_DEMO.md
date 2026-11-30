# Mac Acceptance Testing & Live Demo Guide

This guide is for verifying **Combined implementation** on macOS (without an NVIDIA GPU) and rehearsing the final live demo.

---

## 1. Prerequisites on macOS

1. **Homebrew GCC (required for OpenMP):**
   Apple's default `clang` / `gcc` alias does not ship OpenMP. Install GCC via Homebrew:
   ```sh
   brew install gcc
   ```
   Verify which versioned binary was installed (for example `gcc-14` or `gcc-15`):
   ```sh
   which gcc-15 || which gcc-14
   ```
2. **Python 3 & Node.js (for the web app):**
   ```sh
   python3 --version
   node --version
   ```
3. **Optional — Open MPI (only if testing distributed MPI hillshade):**
   ```sh
   brew install open-mpi
   ```
   If Open MPI is not installed, the rest of the application, CPU benchmarks, and web UI still work normally.

---

## 2. Mac Acceptance Test Checklist

Run all commands from the `Combined implementation` folder.

### Step A: Native CPU Build & Benchmark (`serial` + `openmp`)
```sh
sh run_macos.sh
```
Confirm:
- `run_macos.sh` auto-detects your Homebrew GCC (`gcc-16` through `gcc-11`).
- `Serial and OpenMP builds complete.` appears with no errors.
- `hillshade`, `viewshed`, and `flood` all report `verify=PASS` and `max_diff=0`.
- `terrain-analysis/results/benchmarks/cpu_benchmarks.csv` is updated.

### Step B: Optional MPI & Applied Python GPU Verification
If Open MPI is installed:
```sh
make -C terrain-analysis mpi
python3 terrain-analysis/python/benchmark_mpi.py --size 512x512 --ranks 4
```
Confirm:
- `hillshade` reports `MPI(4 ranks)=... ms`, `verify=PASS`, and `max_diff=0`.
- `terrain-analysis/results/benchmarks/mpi_benchmarks.csv` is saved.

*(To confirm graceful fallback when MPI is absent, run `python3 terrain-analysis/python/benchmark_mpi.py --optional`.)*

If PyTorch / Numba are installed, you can also verify the applied Python hillshade against Serial C:
```sh
python3 terrain-analysis/python/hillshade_applied_gpu.py --size 512x512 --backend both
```

### Step C: Start the Web Application
1. Install Python dependencies (once):
   ```sh
   python3 -m pip install -r terrain-analysis/requirements.txt
   ```
2. Terminal 1 — Start the local API:
   ```sh
   python3 -m uvicorn web.server:app --app-dir terrain-analysis --host 127.0.0.1 --port 8000
   ```
3. Terminal 2 — Install frontend packages (once) and start Vite:
   ```sh
   cd terrain-analysis/frontend
   npm ci
   npm run dev
   ```
4. Open `http://localhost:3000` in your browser.

### Step D: Browser Verification on Mac
1. **Step 1 (Globe):** Wait for the default **Kodagu** DEM crop to load (or select another preset / coordinate), then click **Proceed to terrain analysis**.
2. **Step 2 (Terrain Analysis):**
   - Test **Hillshade**, **Viewshed**, and **Flood**:
     - Adjust a slider or click the raster to move the observer/seed, and confirm the JavaScript preview updates immediately.
     - Set **OpenMP threads** (e.g., `4`) and click **Run serial + parallel comparison**.
     - Confirm `Output check: PASS · 0 mismatches` and both **Serial C** and **OpenMP C** timings appear.
     - Toggle **Serial mode** and **Parallel mode (OpenMP)** and confirm the comparison details switch (`1 thread (serial)` vs `4 OpenMP threads`) without implying the map preview was rendered by the native run.
     - Change any parameter or thread count and confirm the previous native comparison clears immediately (no stale results).
3. **Step 3 (Analysis Results):**
   - Confirm **Same workload: native C benchmark** shows your live comparison (or the recorded `512×512` benchmark when no live run is active for the current settings), along with **Parallel efficiency** and the **Parallel pattern** note.
   - Confirm **Local CPU: hillshade, viewshed and seeded flood** shows the benchmark table and both SVG graphs (**Serial vs. OpenMP runtime** and **OpenMP speedup & efficiency**).
   - Confirm **Distributed CPU (optional): MPI hillshade** shows your MPI row if you ran Step B, or the optional note if you skipped it.
   - Confirm **Cloud GPU: CUDA and OpenACC hillshade** loads the imported Tesla T4 results, displays the **Kernel-only vs. Compute+Transfer speedup** and **H2D / Kernel / D2H** stacked SVG graphs, and **explicitly labels them as cloud Tesla T4 measurements (not Mac GPU measurements)** with Copernicus provenance.

---

## 3. Short Live Demo Script (2–3 Minutes)

1. **Load real terrain (Step 1):**
   - Show the 3D globe and load **Kodagu** (or any preset), noting it uses real **Copernicus GLO-30** satellite elevation data (30 m grid), not synthetic terrain.
2. **Interactive analysis + live CPU comparison (Step 2):**
   - On **Hillshade**, change **Sun azimuth** or **Slope threshold** to show the responsive single-threaded JavaScript preview updating live.
   - Select **OpenMP threads = 4** and click **Run serial + parallel comparison** to compile/run native **Serial C** vs **OpenMP C** on the exact same grid and verify `0` mismatches.
   - Briefly switch to **Viewshed** (move observer) and **Flood** (change water rise) and rerun one to show how different workloads scale differently.
3. **Results & architecture comparison (Step 3):**
   - Open **Analysis Results** and point out:
     - **Local CPU graphs:** Why data-parallel **Hillshade** scales best, **Viewshed** has irregular ray-marching load imbalance, and **Flood** is limited by frontier synchronization.
     - **Distributed CPU (MPI):** Row-strip domain decomposition with 1-row halo exchange (`MPI_Scatterv` / `MPI_Sendrecv` / `MPI_Gatherv`), optional if MPI is installed.
     - **Cloud GPU (CUDA & OpenACC):** Explicitly state these are **recorded cloud NVIDIA Tesla T4** measurements (not measured on either laptop), and highlight the **H2D / Kernel / D2H** stacked graph showing PCIe transfer vs. kernel compute and shared-memory halo tiling (`8×8`, `16×16`, `32×32`).

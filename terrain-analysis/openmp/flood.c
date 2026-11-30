#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <omp.h>
#include "../common/dem_io.h"
#include "../common/timer.h"
#include "../common/error_check.h"

void compute_flood_threshold_openmp(
    const DEMData *dem,
    DEMData *flood_mask,
    float water_level,
    int num_threads
) {
    size_t total = (size_t)dem->rows * dem->cols;
    omp_set_num_threads(num_threads);

    #pragma omp parallel for schedule(static)
    for (size_t i = 0; i < total; i++) {
        flood_mask->data[i] = (dem->data[i] <= water_level && dem->data[i] != dem->nodata) ? 1.0f : 0.0f;
    }
}

int compute_flood_seed_openmp(
    const DEMData *dem,
    DEMData *flood_mask,
    float water_level,
    int seed_r,
    int seed_c,
    int num_threads
) {
    int rows = dem->rows;
    int cols = dem->cols;
    size_t total = (size_t)rows * cols;

    float *buf_in = (float *)calloc(total, sizeof(float));
    float *buf_out = (float *)calloc(total, sizeof(float));
    CHECK_MALLOC(buf_in, total * sizeof(float));
    CHECK_MALLOC(buf_out, total * sizeof(float));

    if (seed_r >= 0 && seed_r < rows && seed_c >= 0 && seed_c < cols) {
        if (dem_get(dem, seed_r, seed_c) <= water_level) {
            buf_in[seed_r * cols + seed_c] = 1.0f;
            buf_out[seed_r * cols + seed_c] = 1.0f;
        }
    }

    omp_set_num_threads(num_threads);
    int iterations = 0;
    int changed = 1;

    while (changed > 0) {
        changed = 0;
        iterations++;

        #pragma omp parallel for collapse(2) reduction(+:changed) schedule(static) \
            shared(buf_in, buf_out, dem, rows, cols, water_level)
        for (int r = 0; r < rows; r++) {
            for (int c = 0; c < cols; c++) {
                int idx = r * cols + c;
                if (buf_in[idx] > 0.5f) {
                    buf_out[idx] = 1.0f;
                    continue;
                }

                float elev = dem->data[idx];
                if (elev > water_level || elev == dem->nodata) {
                    buf_out[idx] = 0.0f;
                    continue;
                }

                int has_flooded_neighbor = 0;
                for (int dr = -1; dr <= 1; dr++) {
                    for (int dc = -1; dc <= 1; dc++) {
                        if (dr == 0 && dc == 0) continue;
                        int nr = r + dr;
                        int nc = c + dc;
                        if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) {
                            if (buf_in[nr * cols + nc] > 0.5f) {
                                has_flooded_neighbor = 1;
                                break;
                            }
                        }
                    }
                    if (has_flooded_neighbor) break;
                }

                if (has_flooded_neighbor) {
                    buf_out[idx] = 1.0f;
                    changed++;
                } else {
                    buf_out[idx] = 0.0f;
                }
            }
        }

        /* Double buffer pointer swap */
        float *tmp = buf_in;
        buf_in = buf_out;
        buf_out = tmp;
    }

    memcpy(flood_mask->data, buf_in, total * sizeof(float));

    free(buf_in);
    free(buf_out);
    return iterations;
}

int main(int argc, char *argv[]) {
    const char *input_prefix = "terrain-analysis/data/processed/kodagu_512x512";
    const char *output_dir = "terrain-analysis/results/outputs";
    float flood_delta = 10.0f;
    int seed_r = 195;
    int seed_c = 0;
    int threads = omp_get_max_threads();

    if (argc > 1) input_prefix = argv[1];
    if (argc > 2) output_dir = argv[2];
    if (argc > 3) flood_delta = atof(argv[3]);
    if (argc > 4) seed_r = atoi(argv[4]);
    if (argc > 5) seed_c = atoi(argv[5]);
    if (argc > 6) threads = atoi(argv[6]);

    printf("====================================================\n");
    printf("[MODULE 3: OPENMP] Terrain-Based Flood Simulation\n");
    printf("====================================================\n");
    printf("Threads configured  : %d\n", threads);

    DEMData dem = {0};
    if (dem_load(input_prefix, &dem) != 0) return EXIT_FAILURE;

    float min_elev = dem.min_elev;
    float water_level = min_elev + flood_delta;
    printf("Water Level (+%.1fm) : %.2f m\n\n", flood_delta, water_level);

    DEMData flood_threshold = {0};
    DEMData flood_seeded = {0};
    dem_allocate(&flood_threshold, dem.rows, dem.cols, dem.cellsize, 0.0f);
    dem_allocate(&flood_seeded, dem.rows, dem.cols, dem.cellsize, 0.0f);

    Timer t;
    timer_start(&t);
    compute_flood_threshold_openmp(&dem, &flood_threshold, water_level, threads);
    double ms_threshold = timer_stop_ms(&t);

    timer_start(&t);
    int iters = compute_flood_seed_openmp(&dem, &flood_seeded, water_level, seed_r, seed_c, threads);
    double ms_seeded = timer_stop_ms(&t);

    size_t total_cells = (size_t)dem.rows * dem.cols;
    size_t cells_seeded = 0;
    for (size_t i = 0; i < total_cells; i++) {
        if (flood_seeded.data[i] > 0.5f) cells_seeded++;
    }

    printf("[MODE A: THRESHOLD] Completed in %.3f ms\n", ms_threshold);
    printf("[MODE B: SEEDED PROPAGATION] Converged in %d iterations (%.6f ms)\n", iters, ms_seeded);
    printf("  --> Flooded cells : %zu / %zu\n\n", cells_seeded, total_cells);

    char path_thresh[512], path_seeded[512];
    snprintf(path_thresh, sizeof(path_thresh), "%s/flood_threshold_openmp", output_dir);
    snprintf(path_seeded, sizeof(path_seeded), "%s/flood_seeded_openmp", output_dir);

    dem_save(path_thresh, &flood_threshold);
    dem_save(path_seeded, &flood_seeded);

    dem_free(&dem);
    dem_free(&flood_threshold);
    dem_free(&flood_seeded);

    printf("====================================================\n");
    printf("[STATUS] OpenMP flood simulation finished successfully.\n");
    printf("====================================================\n");

    return EXIT_SUCCESS;
}

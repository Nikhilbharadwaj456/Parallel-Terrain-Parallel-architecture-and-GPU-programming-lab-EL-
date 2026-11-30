#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include "../common/dem_io.h"
#include "../common/timer.h"
#include "../common/error_check.h"

/**
 * compute_flood_threshold_serial (Mode A)
 * Simple data-parallel elevation threshold.
 * Flooded if dem[r, c] <= water_level.
 */
void compute_flood_threshold_serial(
    const DEMData *dem,
    DEMData *flood_mask,
    float water_level
) {
    size_t total = (size_t)dem->rows * dem->cols;
    for (size_t i = 0; i < total; i++) {
        flood_mask->data[i] = (dem->data[i] <= water_level && dem->data[i] != dem->nodata) ? 1.0f : 0.0f;
    }
}

/**
 * compute_flood_seed_serial (Mode B)
 * Iterative double-buffered seed-based cellular propagation.
 * A cell becomes flooded if its elevation <= water_level AND
 * at least one of its 8 neighbors was flooded in the prior iteration.
 */
int compute_flood_seed_serial(
    const DEMData *dem,
    DEMData *flood_mask,
    float water_level,
    int seed_r,
    int seed_c
) {
    int rows = dem->rows;
    int cols = dem->cols;
    size_t total = (size_t)rows * cols;

    /* Allocate double buffers */
    float *buf_in = (float *)calloc(total, sizeof(float));
    float *buf_out = (float *)calloc(total, sizeof(float));
    CHECK_MALLOC(buf_in, total * sizeof(float));
    CHECK_MALLOC(buf_out, total * sizeof(float));

    /* Initialize seed */
    if (seed_r >= 0 && seed_r < rows && seed_c >= 0 && seed_c < cols) {
        float seed_elev = dem_get(dem, seed_r, seed_c);
        if (seed_elev <= water_level) {
            buf_in[seed_r * cols + seed_c] = 1.0f;
            buf_out[seed_r * cols + seed_c] = 1.0f;
        } else {
            fprintf(stderr, "[WARNING] Seed elevation (%.2fm) > water level (%.2fm)\n", seed_elev, water_level);
        }
    }

    int iterations = 0;
    int changed = 1;

    while (changed > 0) {
        changed = 0;
        iterations++;

        for (int r = 0; r < rows; r++) {
            for (int c = 0; c < cols; c++) {
                int idx = r * cols + c;
                if (buf_in[idx] > 0.5f) {
                    buf_out[idx] = 1.0f; /* Already flooded */
                    continue;
                }

                float elev = dem->data[idx];
                if (elev > water_level || elev == dem->nodata) {
                    buf_out[idx] = 0.0f;
                    continue;
                }

                /* Check 8 neighbors */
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

        /* Swap double buffers */
        float *tmp = buf_in;
        buf_in = buf_out;
        buf_out = tmp;
    }

    /* Copy final result to output */
    memcpy(flood_mask->data, buf_in, total * sizeof(float));

    free(buf_in);
    free(buf_out);
    return iterations;
}

int main(int argc, char *argv[]) {
    const char *input_prefix = "terrain-analysis/data/processed/kodagu_512x512";
    const char *output_dir = "terrain-analysis/results/outputs";
    float flood_delta = 10.0f; /* +10m flood level */
    int seed_r = 195;          /* Lowest valley river outlet in Kodagu 512x512 */
    int seed_c = 0;

    if (argc > 1) input_prefix = argv[1];
    if (argc > 2) output_dir = argv[2];
    if (argc > 3) flood_delta = atof(argv[3]);
    if (argc > 4) seed_r = atoi(argv[4]);
    if (argc > 5) seed_c = atoi(argv[5]);

    printf("====================================================\n");
    printf("[MODULE 3: SERIAL] Terrain-Based Flood Simulation\n");
    printf("====================================================\n");
    printf("Input DEM prefix    : %s\n", input_prefix);
    printf("Output directory    : %s\n", output_dir);

    DEMData dem = {0};
    if (dem_load(input_prefix, &dem) != 0) return EXIT_FAILURE;

    float min_elev = dem.min_elev;
    float water_level = min_elev + flood_delta;
    printf("Terrain Min Elev    : %.2f m\n", min_elev);
    printf("Flood Stage (+%.1fm) : Water Level = %.2f m\n", flood_delta, water_level);
    printf("Seed Location       : (row=%d, col=%d, elev=%.2fm)\n\n",
           seed_r, seed_c, dem_get(&dem, seed_r, seed_c));

    size_t total_cells = (size_t)dem.rows * dem.cols;
    DEMData flood_threshold = {0};
    DEMData flood_seeded = {0};
    dem_allocate(&flood_threshold, dem.rows, dem.cols, dem.cellsize, 0.0f);
    dem_allocate(&flood_seeded, dem.rows, dem.cols, dem.cellsize, 0.0f);

    Timer t;

    /* Mode A: Elevation Threshold */
    timer_start(&t);
    compute_flood_threshold_serial(&dem, &flood_threshold, water_level);
    double ms_threshold = timer_stop_ms(&t);

    size_t cells_threshold = 0;
    for (size_t i = 0; i < total_cells; i++) {
        if (flood_threshold.data[i] > 0.5f) cells_threshold++;
    }

    printf("[MODE A: THRESHOLD] Completed in %.3f ms\n", ms_threshold);
    printf("  --> Flooded cells : %zu / %zu (%.2f%% of terrain)\n\n",
           cells_threshold, total_cells, ((double)cells_threshold / total_cells) * 100.0);

    /* Mode B: Seed-Based Propagation */
    timer_start(&t);
    int iters = compute_flood_seed_serial(&dem, &flood_seeded, water_level, seed_r, seed_c);
    double ms_seeded = timer_stop_ms(&t);

    size_t cells_seeded = 0;
    for (size_t i = 0; i < total_cells; i++) {
        if (flood_seeded.data[i] > 0.5f) cells_seeded++;
    }

    printf("[MODE B: SEEDED PROPAGATION] Converged in %d iterations (%.6f ms)\n", iters, ms_seeded);
    printf("  --> Flooded cells : %zu / %zu (%.2f%% of terrain)\n",
           cells_seeded, total_cells, ((double)cells_seeded / total_cells) * 100.0);
    printf("  --> Unconnected dry depressions filtered: %zu cells\n\n", cells_threshold - cells_seeded);

    /* Save outputs */
    char path_thresh[512], path_seeded[512];
    snprintf(path_thresh, sizeof(path_thresh), "%s/flood_threshold_serial", output_dir);
    snprintf(path_seeded, sizeof(path_seeded), "%s/flood_seeded_serial", output_dir);

    dem_save(path_thresh, &flood_threshold);
    dem_save(path_seeded, &flood_seeded);

    printf("[I/O] Saved threshold mask : %s.bin\n", path_thresh);
    printf("[I/O] Saved seeded mask    : %s.bin\n", path_seeded);

    dem_free(&dem);
    dem_free(&flood_threshold);
    dem_free(&flood_seeded);

    printf("\n====================================================\n");
    printf("[STATUS] Serial flood simulation finished successfully.\n");
    printf("====================================================\n");

    return EXIT_SUCCESS;
}

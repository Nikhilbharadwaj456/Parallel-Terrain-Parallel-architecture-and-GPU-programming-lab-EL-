#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include "../common/dem_io.h"
#include "../common/timer.h"
#include "../common/error_check.h"

/**
 * compute_viewshed_serial
 * Computes line-of-sight visibility mask for every target cell (r_t, c_t)
 * relative to observer (r_obs, c_obs) with eye height obs_height.
 * 
 * Algorithm:
 * - Direct raymarching using Chebyshev step interpolation.
 * - Compares elevation tangent angle: tan(theta) = (Z - Z_obs) / Dist.
 * - Output: 1.0f (Visible) or 0.0f (Blocked / Out of Range).
 */
void compute_viewshed_serial(
    const DEMData *dem,
    DEMData *viewshed,
    int r_obs,
    int c_obs,
    float obs_height,
    float target_height,
    float max_radius_cells
) {
    int rows = dem->rows;
    int cols = dem->cols;
    float cellsize = dem->cellsize;

    float z_obs = dem_get(dem, r_obs, c_obs) + obs_height;
    float max_radius_sq = max_radius_cells * max_radius_cells;

    for (int r = 0; r < rows; r++) {
        for (int c = 0; c < cols; c++) {
            /* 1. Distance check */
            float dr = (float)(r - r_obs);
            float dc = (float)(c - c_obs);
            float dist_sq = dr * dr + dc * dc;

            if (dist_sq > max_radius_sq) {
                dem_set(viewshed, r, c, 0.0f);
                continue;
            }

            /* Observer cell is always visible */
            if (r == r_obs && c == c_obs) {
                dem_set(viewshed, r, c, 1.0f);
                continue;
            }

            /* Target point elevation and distance */
            float z_target = dem_get(dem, r, c) + target_height;
            float dist_target = sqrtf(dist_sq) * cellsize;
            float tan_target = (z_target - z_obs) / dist_target;

            /* Raymarching from observer to target */
            int steps = (int)fmaxf(fabsf(dr), fabsf(dc));
            int is_visible = 1;

            for (int k = 1; k < steps; k++) {
                float t = (float)k / (float)steps;
                int r_k = (int)roundf(r_obs + t * dr);
                int c_k = (int)roundf(c_obs + t * dc);

                if (r_k < 0 || r_k >= rows || c_k < 0 || c_k >= cols) continue;

                float z_inter = dem_get(dem, r_k, c_k);
                float dr_k = (float)(r_k - r_obs);
                float dc_k = (float)(c_k - c_obs);
                float dist_k = sqrtf(dr_k * dr_k + dc_k * dc_k) * cellsize;

                if (dist_k > 0.0f) {
                    float tan_inter = (z_inter - z_obs) / dist_k;
                    if (tan_inter >= tan_target) {
                        is_visible = 0;
                        break; /* Blocked by intermediate terrain */
                    }
                }
            }

            dem_set(viewshed, r, c, is_visible ? 1.0f : 0.0f);
        }
    }
}

int main(int argc, char *argv[]) {
    const char *input_prefix = "terrain-analysis/data/processed/kodagu_512x512";
    const char *output_dir = "terrain-analysis/results/outputs";
    int obs_r = 419;  /* Peak elevation point */
    int obs_c = 124;
    float obs_height = 2.0f;
    float max_radius = 250.0f;
    float target_height = 0.0f;

    if (argc > 1) input_prefix = argv[1];
    if (argc > 2) output_dir = argv[2];
    if (argc > 3) obs_r = atoi(argv[3]);
    if (argc > 4) obs_c = atoi(argv[4]);
    if (argc > 5) obs_height = atof(argv[5]);
    if (argc > 6) max_radius = atof(argv[6]);
    if (argc > 7) target_height = atof(argv[7]);

    printf("====================================================\n");
    printf("[MODULE 2: SERIAL] Viewshed Line-of-Sight Analysis\n");
    printf("====================================================\n");
    printf("Input DEM prefix    : %s\n", input_prefix);
    printf("Output directory    : %s\n", output_dir);

    DEMData dem = {0};
    if (dem_load(input_prefix, &dem) != 0) {
        fprintf(stderr, "[ERROR] Failed to load DEM: %s\n", input_prefix);
        return EXIT_FAILURE;
    }

    if (obs_r < 0 || obs_r >= dem.rows || obs_c < 0 || obs_c >= dem.cols) {
        obs_r = dem.rows / 2;
        obs_c = dem.cols / 2;
    }

    float ground_elev = dem_get(&dem, obs_r, obs_c);
    printf("Observer Location   : (row=%d, col=%d)\n", obs_r, obs_c);
    printf("Observer Elevation  : Ground = %.2fm + Eye Level = %.2fm (Total = %.2fm)\n",
           ground_elev, obs_height, ground_elev + obs_height);
    printf("Maximum Radius      : %.1f cells (%.1f km)\n\n",
           max_radius, (max_radius * dem.cellsize) / 1000.0f);

    DEMData viewshed = {0};
    dem_allocate(&viewshed, dem.rows, dem.cols, dem.cellsize, 0.0f);

    Timer t;
    timer_start(&t);
    compute_viewshed_serial(&dem, &viewshed, obs_r, obs_c, obs_height, target_height, max_radius);
    double elapsed_ms = timer_stop_ms(&t);

    /* Compute visibility statistics */
    size_t total_cells = (size_t)dem.rows * dem.cols;
    size_t visible_cells = 0;
    size_t in_radius_cells = 0;

    for (size_t i = 0; i < total_cells; i++) {
        if (viewshed.data[i] > 0.5f) visible_cells++;
    }

    float max_r_sq = max_radius * max_radius;
    for (int r = 0; r < dem.rows; r++) {
        for (int c = 0; c < dem.cols; c++) {
            float dr = (float)(r - obs_r);
            float dc = (float)(c - obs_c);
            if (dr * dr + dc * dc <= max_r_sq) in_radius_cells++;
        }
    }

    double pct_total = ((double)visible_cells / total_cells) * 100.0;
    double pct_radius = ((double)visible_cells / in_radius_cells) * 100.0;
    double throughput = ((double)total_cells / 1e6) / (elapsed_ms / 1000.0);

    printf("[COMPUTE] Viewshed completed in %.6f ms (Throughput: %.2f Mcells/s)\n",
           elapsed_ms, throughput);
    printf("  --> Visible cells : %zu / %zu in radius (%.2f%% visible within range)\n",
           visible_cells, in_radius_cells, pct_radius);
    printf("  --> Total Grid    : %zu / %zu (%.2f%% of whole DEM)\n\n",
           visible_cells, total_cells, pct_total);

    char out_path[512];
    snprintf(out_path, sizeof(out_path), "%s/viewshed_serial", output_dir);
    dem_save(out_path, &viewshed);
    printf("[I/O] Visibility mask saved to: %s.bin\n", out_path);

    dem_free(&dem);
    dem_free(&viewshed);

    printf("\n====================================================\n");
    printf("[STATUS] Serial viewshed finished successfully.\n");
    printf("====================================================\n");

    return EXIT_SUCCESS;
}

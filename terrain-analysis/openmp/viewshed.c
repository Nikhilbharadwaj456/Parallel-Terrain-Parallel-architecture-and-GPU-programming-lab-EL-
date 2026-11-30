#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <omp.h>
#include "../common/dem_io.h"
#include "../common/timer.h"
#include "../common/error_check.h"

typedef enum {
    SCHED_STATIC,
    SCHED_DYNAMIC
} ScheduleType;

/**
 * compute_viewshed_openmp
 * Parallel raymarching line-of-sight analysis.
 * Demonstrates load imbalance mitigation between static and dynamic scheduling.
 */
void compute_viewshed_openmp(
    const DEMData *dem,
    DEMData *viewshed,
    int r_obs,
    int c_obs,
    float obs_height,
    float target_height,
    float max_radius_cells,
    int num_threads,
    ScheduleType sched_type,
    int chunk_size
) {
    int rows = dem->rows;
    int cols = dem->cols;
    float cellsize = dem->cellsize;

    float z_obs = dem_get(dem, r_obs, c_obs) + obs_height;
    float max_radius_sq = max_radius_cells * max_radius_cells;

    omp_set_num_threads(num_threads);

    if (sched_type == SCHED_STATIC) {
        #pragma omp parallel for collapse(2) schedule(static, chunk_size) default(none) \
            shared(dem, viewshed, r_obs, c_obs, z_obs, max_radius_sq, cellsize, rows, cols, target_height, chunk_size)
        for (int r = 0; r < rows; r++) {
            for (int c = 0; c < cols; c++) {
                float dr = (float)(r - r_obs);
                float dc = (float)(c - c_obs);
                float dist_sq = dr * dr + dc * dc;

                if (dist_sq > max_radius_sq) {
                    dem_set(viewshed, r, c, 0.0f);
                    continue;
                }

                if (r == r_obs && c == c_obs) {
                    dem_set(viewshed, r, c, 1.0f);
                    continue;
                }

                float z_target = dem_get(dem, r, c) + target_height;
                float dist_target = sqrtf(dist_sq) * cellsize;
                float tan_target = (z_target - z_obs) / dist_target;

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
                            break;
                        }
                    }
                }

                dem_set(viewshed, r, c, is_visible ? 1.0f : 0.0f);
            }
        }
    } else {
        #pragma omp parallel for collapse(2) schedule(dynamic, chunk_size) default(none) \
            shared(dem, viewshed, r_obs, c_obs, z_obs, max_radius_sq, cellsize, rows, cols, target_height, chunk_size)
        for (int r = 0; r < rows; r++) {
            for (int c = 0; c < cols; c++) {
                float dr = (float)(r - r_obs);
                float dc = (float)(c - c_obs);
                float dist_sq = dr * dr + dc * dc;

                if (dist_sq > max_radius_sq) {
                    dem_set(viewshed, r, c, 0.0f);
                    continue;
                }

                if (r == r_obs && c == c_obs) {
                    dem_set(viewshed, r, c, 1.0f);
                    continue;
                }

                float z_target = dem_get(dem, r, c) + target_height;
                float dist_target = sqrtf(dist_sq) * cellsize;
                float tan_target = (z_target - z_obs) / dist_target;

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
                            break;
                        }
                    }
                }

                dem_set(viewshed, r, c, is_visible ? 1.0f : 0.0f);
            }
        }
    }
}

int main(int argc, char *argv[]) {
    const char *input_prefix = "terrain-analysis/data/processed/kodagu_512x512";
    const char *output_dir = "terrain-analysis/results/outputs";
    int obs_r = 419;
    int obs_c = 124;
    float obs_height = 2.0f;
    float target_height = 0.0f;
    float max_radius = 250.0f;
    int threads = omp_get_max_threads();
    const char *sched_str = "dynamic";

    if (argc > 1) input_prefix = argv[1];
    if (argc > 2) output_dir = argv[2];
    if (argc > 3) obs_r = atoi(argv[3]);
    if (argc > 4) obs_c = atoi(argv[4]);
    if (argc > 5) sched_str = argv[5];
    if (argc > 6) threads = atoi(argv[6]);
    if (argc > 7) obs_height = (float)atof(argv[7]);
    if (argc > 8) target_height = (float)atof(argv[8]);
    if (argc > 9) max_radius = (float)atof(argv[9]);

    ScheduleType sched_type = (strcmp(sched_str, "static") == 0) ? SCHED_STATIC : SCHED_DYNAMIC;

    printf("====================================================\n");
    printf("[MODULE 2: OPENMP] Viewshed Line-of-Sight Analysis\n");
    printf("====================================================\n");
    printf("Input DEM prefix    : %s\n", input_prefix);
    printf("Output directory    : %s\n", output_dir);
    printf("Threads configured  : %d\n", threads);
    printf("Schedule policy     : %s (chunk_size=16)\n\n", sched_str);

    DEMData dem = {0};
    if (dem_load(input_prefix, &dem) != 0) {
        fprintf(stderr, "[ERROR] Failed to load DEM: %s\n", input_prefix);
        return EXIT_FAILURE;
    }

    DEMData viewshed = {0};
    dem_allocate(&viewshed, dem.rows, dem.cols, dem.cellsize, 0.0f);

    Timer t;
    timer_start(&t);
    compute_viewshed_openmp(&dem, &viewshed, obs_r, obs_c, obs_height, target_height, max_radius,
                           threads, sched_type, 16);
    double elapsed_ms = timer_stop_ms(&t);

    size_t total_cells = (size_t)dem.rows * dem.cols;
    size_t visible_cells = 0;
    for (size_t i = 0; i < total_cells; i++) {
        if (viewshed.data[i] > 0.5f) visible_cells++;
    }

    double throughput = ((double)total_cells / 1e6) / (elapsed_ms / 1000.0);
    printf("[COMPUTE] Completed in %.6f ms (Throughput: %.2f Mcells/s)\n", elapsed_ms, throughput);
    printf("  --> Visible cells : %zu / %zu (%.2f%% of total grid)\n\n",
           visible_cells, total_cells, ((double)visible_cells / total_cells) * 100.0);

    char out_path[512];
    snprintf(out_path, sizeof(out_path), "%s/viewshed_openmp", output_dir);
    dem_save(out_path, &viewshed);
    printf("[I/O] Visibility mask saved to: %s.bin\n", out_path);

    dem_free(&dem);
    dem_free(&viewshed);

    printf("\n====================================================\n");
    printf("[STATUS] OpenMP viewshed finished successfully.\n");
    printf("====================================================\n");

    return EXIT_SUCCESS;
}

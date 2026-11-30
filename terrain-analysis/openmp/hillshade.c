#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <omp.h>
#include "../common/dem_io.h"
#include "../common/timer.h"
#include "../common/error_check.h"

#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif

#define DEG_TO_RAD(d) ((float)((d) * (M_PI / 180.0)))
#define RAD_TO_DEG(r) ((float)((r) * (180.0 / M_PI)))

typedef enum {
    SCHED_STATIC,
    SCHED_DYNAMIC,
    SCHED_GUIDED
} ScheduleType;

/**
 * compute_hillshade_openmp
 * Parallel Horn's method using OpenMP #pragma omp parallel for collapse(2).
 * 
 * Supports:
 *  - Static scheduling: chunks assigned round-robin at loop start (low overhead)
 *  - Dynamic scheduling: chunks claimed dynamically from work queue (load balanced)
 *  - Guided scheduling: chunk sizes shrink exponentially as work progresses
 */
void compute_hillshade_openmp(
    const DEMData *dem,
    DEMData *hillshade,
    DEMData *slope,
    DEMData *aspect,
    float sun_azimuth_deg,
    float sun_altitude_deg,
    int num_threads,
    ScheduleType sched_type,
    int chunk_size
) {
    int rows = dem->rows;
    int cols = dem->cols;
    float cellsize = dem->cellsize;

    float zenith_rad = DEG_TO_RAD(90.0f - sun_altitude_deg);
    float azimuth_rad = DEG_TO_RAD(sun_azimuth_deg);
    float cos_zenith = cosf(zenith_rad);
    float sin_zenith = sinf(zenith_rad);
    float inv_8_cellsize = 1.0f / (8.0f * cellsize);

    omp_set_num_threads(num_threads);

    if (sched_type == SCHED_STATIC) {
        #pragma omp parallel for collapse(2) schedule(static, chunk_size) default(none) \
            shared(dem, hillshade, slope, aspect, rows, cols, inv_8_cellsize, \
                   cos_zenith, sin_zenith, azimuth_rad, chunk_size)
        for (int r = 1; r < rows - 1; r++) {
            for (int c = 1; c < cols - 1; c++) {
                float a = dem_get(dem, r - 1, c - 1);
                float b = dem_get(dem, r - 1, c    );
                float c_val = dem_get(dem, r - 1, c + 1);

                float d = dem_get(dem, r    , c - 1);
                float f = dem_get(dem, r    , c + 1);

                float g = dem_get(dem, r + 1, c - 1);
                float h = dem_get(dem, r + 1, c    );
                float i = dem_get(dem, r + 1, c + 1);

                float dzdx = ((c_val + 2.0f * f + i) - (a + 2.0f * d + g)) * inv_8_cellsize;
                float dzdy = ((g + 2.0f * h + i) - (a + 2.0f * b + c_val)) * inv_8_cellsize;

                float grad_sq = dzdx * dzdx + dzdy * dzdy;
                float slope_rad = atanf(sqrtf(grad_sq));
                float slope_deg = RAD_TO_DEG(slope_rad);

                float aspect_rad = 0.0f;
                if (dzdx != 0.0f || dzdy != 0.0f) {
                    aspect_rad = atan2f(dzdy, -dzdx);
                    if (aspect_rad < 0.0f) aspect_rad += 2.0f * (float)M_PI;
                }
                float aspect_deg = RAD_TO_DEG(aspect_rad);

                float cos_factor = cosf(azimuth_rad - aspect_rad);
                float hs = 255.0f * (cos_zenith * cosf(slope_rad) + sin_zenith * sinf(slope_rad) * cos_factor);

                if (hs < 0.0f) hs = 0.0f;
                if (hs > 255.0f) hs = 255.0f;

                dem_set(hillshade, r, c, hs);
                if (slope) dem_set(slope, r, c, slope_deg);
                if (aspect) dem_set(aspect, r, c, aspect_deg);
            }
        }
    } else if (sched_type == SCHED_DYNAMIC) {
        #pragma omp parallel for collapse(2) schedule(dynamic, chunk_size) default(none) \
            shared(dem, hillshade, slope, aspect, rows, cols, inv_8_cellsize, \
                   cos_zenith, sin_zenith, azimuth_rad, chunk_size)
        for (int r = 1; r < rows - 1; r++) {
            for (int c = 1; c < cols - 1; c++) {
                float a = dem_get(dem, r - 1, c - 1);
                float b = dem_get(dem, r - 1, c    );
                float c_val = dem_get(dem, r - 1, c + 1);

                float d = dem_get(dem, r    , c - 1);
                float f = dem_get(dem, r    , c + 1);

                float g = dem_get(dem, r + 1, c - 1);
                float h = dem_get(dem, r + 1, c    );
                float i = dem_get(dem, r + 1, c + 1);

                float dzdx = ((c_val + 2.0f * f + i) - (a + 2.0f * d + g)) * inv_8_cellsize;
                float dzdy = ((g + 2.0f * h + i) - (a + 2.0f * b + c_val)) * inv_8_cellsize;

                float grad_sq = dzdx * dzdx + dzdy * dzdy;
                float slope_rad = atanf(sqrtf(grad_sq));
                float slope_deg = RAD_TO_DEG(slope_rad);

                float aspect_rad = 0.0f;
                if (dzdx != 0.0f || dzdy != 0.0f) {
                    aspect_rad = atan2f(dzdy, -dzdx);
                    if (aspect_rad < 0.0f) aspect_rad += 2.0f * (float)M_PI;
                }
                float aspect_deg = RAD_TO_DEG(aspect_rad);

                float cos_factor = cosf(azimuth_rad - aspect_rad);
                float hs = 255.0f * (cos_zenith * cosf(slope_rad) + sin_zenith * sinf(slope_rad) * cos_factor);

                if (hs < 0.0f) hs = 0.0f;
                if (hs > 255.0f) hs = 255.0f;

                dem_set(hillshade, r, c, hs);
                if (slope) dem_set(slope, r, c, slope_deg);
                if (aspect) dem_set(aspect, r, c, aspect_deg);
            }
        }
    } else { /* Guided */
        #pragma omp parallel for collapse(2) schedule(guided, chunk_size) default(none) \
            shared(dem, hillshade, slope, aspect, rows, cols, inv_8_cellsize, \
                   cos_zenith, sin_zenith, azimuth_rad, chunk_size)
        for (int r = 1; r < rows - 1; r++) {
            for (int c = 1; c < cols - 1; c++) {
                float a = dem_get(dem, r - 1, c - 1);
                float b = dem_get(dem, r - 1, c    );
                float c_val = dem_get(dem, r - 1, c + 1);

                float d = dem_get(dem, r    , c - 1);
                float f = dem_get(dem, r    , c + 1);

                float g = dem_get(dem, r + 1, c - 1);
                float h = dem_get(dem, r + 1, c    );
                float i = dem_get(dem, r + 1, c + 1);

                float dzdx = ((c_val + 2.0f * f + i) - (a + 2.0f * d + g)) * inv_8_cellsize;
                float dzdy = ((g + 2.0f * h + i) - (a + 2.0f * b + c_val)) * inv_8_cellsize;

                float grad_sq = dzdx * dzdx + dzdy * dzdy;
                float slope_rad = atanf(sqrtf(grad_sq));
                float slope_deg = RAD_TO_DEG(slope_rad);

                float aspect_rad = 0.0f;
                if (dzdx != 0.0f || dzdy != 0.0f) {
                    aspect_rad = atan2f(dzdy, -dzdx);
                    if (aspect_rad < 0.0f) aspect_rad += 2.0f * (float)M_PI;
                }
                float aspect_deg = RAD_TO_DEG(aspect_rad);

                float cos_factor = cosf(azimuth_rad - aspect_rad);
                float hs = 255.0f * (cos_zenith * cosf(slope_rad) + sin_zenith * sinf(slope_rad) * cos_factor);

                if (hs < 0.0f) hs = 0.0f;
                if (hs > 255.0f) hs = 255.0f;

                dem_set(hillshade, r, c, hs);
                if (slope) dem_set(slope, r, c, slope_deg);
                if (aspect) dem_set(aspect, r, c, aspect_deg);
            }
        }
    }

    /* Boundary replication (parallelized over perimeter) */
    #pragma omp parallel for schedule(static)
    for (int c = 0; c < cols; c++) {
        dem_set(hillshade, 0, c, dem_get(hillshade, 1, c));
        if (slope) dem_set(slope, 0, c, dem_get(slope, 1, c));
        if (aspect) dem_set(aspect, 0, c, dem_get(aspect, 1, c));

        dem_set(hillshade, rows - 1, c, dem_get(hillshade, rows - 2, c));
        if (slope) dem_set(slope, rows - 1, c, dem_get(slope, rows - 2, c));
        if (aspect) dem_set(aspect, rows - 1, c, dem_get(aspect, rows - 2, c));
    }

    #pragma omp parallel for schedule(static)
    for (int r = 0; r < rows; r++) {
        dem_set(hillshade, r, 0, dem_get(hillshade, r, 1));
        if (slope) dem_set(slope, r, 0, dem_get(slope, r, 1));
        if (aspect) dem_set(aspect, r, 0, dem_get(aspect, r, 1));

        dem_set(hillshade, r, cols - 1, dem_get(hillshade, r, cols - 2));
        if (slope) dem_set(slope, r, cols - 1, dem_get(slope, r, cols - 2));
        if (aspect) dem_set(aspect, r, cols - 1, dem_get(aspect, r, cols - 2));
    }
}

int main(int argc, char *argv[]) {
    const char *input_prefix = "terrain-analysis/data/processed/kodagu_512x512";
    const char *output_dir = "terrain-analysis/results/outputs";
    int requested_threads = omp_get_max_threads();
    const char *sched_arg = "static";
    float sun_azimuth = 315.0f;
    float sun_altitude = 45.0f;
    int runs = 5;

    if (argc > 1) input_prefix = argv[1];
    if (argc > 2) output_dir = argv[2];
    if (argc > 3) sched_arg = argv[3];
    if (argc > 4) requested_threads = atoi(argv[4]);
    if (argc > 5) sun_azimuth = (float)atof(argv[5]);
    if (argc > 6) sun_altitude = (float)atof(argv[6]);
    if (argc > 7) runs = atoi(argv[7]);

    if (requested_threads <= 0) requested_threads = omp_get_max_threads();
    if (runs <= 0) runs = 1;

    ScheduleType sched_type = SCHED_STATIC;
    if (strcmp(sched_arg, "dynamic") == 0) sched_type = SCHED_DYNAMIC;
    else if (strcmp(sched_arg, "guided") == 0) sched_type = SCHED_GUIDED;

    printf("====================================================\n");
    printf("[MODULE 1: OPENMP] Hillshade, Slope, and Aspect\n");
    printf("====================================================\n");
    printf("Input DEM prefix    : %s\n", input_prefix);
    printf("Output directory    : %s\n", output_dir);
    printf("Hardware threads    : %d available\n", omp_get_max_threads());
    printf("Configured threads  : %d\n", requested_threads);
    printf("Schedule policy     : %s (chunk_size=16)\n\n", sched_arg);

    DEMData dem = {0};
    if (dem_load(input_prefix, &dem) != 0) {
        fprintf(stderr, "[ERROR] Failed to load DEM: %s\n", input_prefix);
        return EXIT_FAILURE;
    }

    DEMData hillshade = {0}, slope = {0}, aspect = {0};
    dem_allocate(&hillshade, dem.rows, dem.cols, dem.cellsize, -9999.0f);
    dem_allocate(&slope, dem.rows, dem.cols, dem.cellsize, -9999.0f);
    dem_allocate(&aspect, dem.rows, dem.cols, dem.cellsize, -9999.0f);

    /* Benchmark across warm-up and timed iterations */
    double best_time_ms = 1e9;
    double total_time_ms = 0.0;

    for (int run = 0; run < runs; run++) {
        Timer t;
        timer_start(&t);
        compute_hillshade_openmp(&dem, &hillshade, &slope, &aspect,
                                sun_azimuth, sun_altitude, requested_threads,
                                sched_type, 16);
        double elapsed = timer_stop_ms(&t);
        if (elapsed < best_time_ms) best_time_ms = elapsed;
        total_time_ms += elapsed;
    }

    double avg_time_ms = total_time_ms / runs;
    double throughput = ((double)dem.rows * dem.cols / 1e6) / (best_time_ms / 1000.0);

    printf("[COMPUTE] Completed %d runs:\n", runs);
    printf("  --> Best Execution Time: %.6f ms\n", best_time_ms);
    printf("  --> Mean Execution Time: %.6f ms\n", avg_time_ms);
    printf("  --> Peak Throughput    : %.2f Million cells/sec\n\n", throughput);

    /* Save Outputs */
    char hs_path[512], slope_path[512], aspect_path[512];
    snprintf(hs_path, sizeof(hs_path), "%s/hillshade_openmp", output_dir);
    snprintf(slope_path, sizeof(slope_path), "%s/slope_openmp", output_dir);
    snprintf(aspect_path, sizeof(aspect_path), "%s/aspect_openmp", output_dir);

    dem_save(hs_path, &hillshade);
    dem_save(slope_path, &slope);
    dem_save(aspect_path, &aspect);

    printf("[I/O] Saved hillshade: %s.bin (Range: %.1f - %.1f)\n", 
           hs_path, hillshade.min_elev, hillshade.max_elev);
    printf("[I/O] Saved slope    : %s.bin\n", slope_path);
    printf("[I/O] Saved aspect   : %s.bin\n", aspect_path);

    dem_free(&dem);
    dem_free(&hillshade);
    dem_free(&slope);
    dem_free(&aspect);

    printf("\n====================================================\n");
    printf("[STATUS] OpenMP execution finished successfully.\n");
    printf("====================================================\n");

    return EXIT_SUCCESS;
}

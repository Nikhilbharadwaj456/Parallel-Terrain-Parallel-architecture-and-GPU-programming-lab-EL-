#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include "../common/dem_io.h"
#include "../common/timer.h"
#include "../common/error_check.h"

#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif

#define DEG_TO_RAD(d) ((float)((d) * (M_PI / 180.0)))
#define RAD_TO_DEG(r) ((float)((r) * (180.0 / M_PI)))

/**
 * compute_hillshade_slope_aspect_serial
 * Computes Horn's 3x3 finite difference gradients, slope, aspect, and hillshade.
 * 
 * Sun parameters:
 *  - Azimuth: 315.0 degrees (North-West illumination)
 *  - Altitude: 45.0 degrees
 *  - Zenith: 90.0 - 45.0 = 45.0 degrees
 */
void compute_hillshade_slope_aspect_serial(
    const DEMData *dem,
    DEMData *hillshade,
    DEMData *slope,
    DEMData *aspect,
    float sun_azimuth_deg,
    float sun_altitude_deg
) {
    int rows = dem->rows;
    int cols = dem->cols;
    float cellsize = dem->cellsize;

    /* Precompute lighting angles in radians */
    float zenith_rad = DEG_TO_RAD(90.0f - sun_altitude_deg);
    float azimuth_rad = DEG_TO_RAD(sun_azimuth_deg);
    float cos_zenith = cosf(zenith_rad);
    float sin_zenith = sinf(zenith_rad);

    float inv_8_cellsize = 1.0f / (8.0f * cellsize);

    /* 1. Compute interior cells [1, rows-2] x [1, cols-2] */
    for (int r = 1; r < rows - 1; r++) {
        for (int c = 1; c < cols - 1; c++) {
            /* 3x3 Neighborhood:
             * a b c
             * d e f
             * g h i
             */
            float a = dem_get(dem, r - 1, c - 1);
            float b = dem_get(dem, r - 1, c    );
            float c_val = dem_get(dem, r - 1, c + 1);

            float d = dem_get(dem, r    , c - 1);
            /* e = center = dem_get(dem, r, c); */
            float f = dem_get(dem, r    , c + 1);

            float g = dem_get(dem, r + 1, c - 1);
            float h = dem_get(dem, r + 1, c    );
            float i = dem_get(dem, r + 1, c + 1);

            /* Horn's formula for orthogonal gradients */
            float dzdx = ((c_val + 2.0f * f + i) - (a + 2.0f * d + g)) * inv_8_cellsize;
            float dzdy = ((g + 2.0f * h + i) - (a + 2.0f * b + c_val)) * inv_8_cellsize;

            /* Slope in radians and degrees */
            float grad_sq = dzdx * dzdx + dzdy * dzdy;
            float slope_rad = atanf(sqrtf(grad_sq));
            float slope_deg = RAD_TO_DEG(slope_rad);

            /* Aspect in radians [0, 2*PI) */
            float aspect_rad = 0.0f;
            if (dzdx != 0.0f || dzdy != 0.0f) {
                aspect_rad = atan2f(dzdy, -dzdx);
                if (aspect_rad < 0.0f) {
                    aspect_rad += 2.0f * (float)M_PI;
                }
            }
            float aspect_deg = RAD_TO_DEG(aspect_rad);

            /* Hillshade formula: 255 * (cos(zenith)*cos(slope) + sin(zenith)*sin(slope)*cos(azimuth - aspect)) */
            float cos_factor = cosf(azimuth_rad - aspect_rad);
            float hs = 255.0f * (cos_zenith * cosf(slope_rad) + sin_zenith * sinf(slope_rad) * cos_factor);

            /* Clamp to [0, 255] */
            if (hs < 0.0f) hs = 0.0f;
            if (hs > 255.0f) hs = 255.0f;

            dem_set(hillshade, r, c, hs);
            if (slope) dem_set(slope, r, c, slope_deg);
            if (aspect) dem_set(aspect, r, c, aspect_deg);
        }
    }

    /* 2. Replicate boundary cells from nearest interior neighbor */
    for (int c = 0; c < cols; c++) {
        /* Top border */
        dem_set(hillshade, 0, c, dem_get(hillshade, 1, c));
        if (slope) dem_set(slope, 0, c, dem_get(slope, 1, c));
        if (aspect) dem_set(aspect, 0, c, dem_get(aspect, 1, c));

        /* Bottom border */
        dem_set(hillshade, rows - 1, c, dem_get(hillshade, rows - 2, c));
        if (slope) dem_set(slope, rows - 1, c, dem_get(slope, rows - 2, c));
        if (aspect) dem_set(aspect, rows - 1, c, dem_get(aspect, rows - 2, c));
    }

    for (int r = 0; r < rows; r++) {
        /* Left border */
        dem_set(hillshade, r, 0, dem_get(hillshade, r, 1));
        if (slope) dem_set(slope, r, 0, dem_get(slope, r, 1));
        if (aspect) dem_set(aspect, r, 0, dem_get(aspect, r, 1));

        /* Right border */
        dem_set(hillshade, r, cols - 1, dem_get(hillshade, r, cols - 2));
        if (slope) dem_set(slope, r, cols - 1, dem_get(slope, r, cols - 2));
        if (aspect) dem_set(aspect, r, cols - 1, dem_get(aspect, r, cols - 2));
    }
}

int main(int argc, char *argv[]) {
    const char *input_prefix = "terrain-analysis/data/processed/kodagu_512x512";
    const char *output_dir = "terrain-analysis/results/outputs";

    if (argc > 1) {
        input_prefix = argv[1];
    }
    if (argc > 2) {
        output_dir = argv[2];
    }
    float sun_azimuth = argc > 3 ? (float)atof(argv[3]) : 315.0f;
    float sun_altitude = argc > 4 ? (float)atof(argv[4]) : 45.0f;

    printf("====================================================\n");
    printf("[MODULE 1: SERIAL] Hillshade, Slope, and Aspect\n");
    printf("====================================================\n");
    printf("Input DEM prefix : %s\n", input_prefix);
    printf("Output directory : %s\n\n", output_dir);

    /* 1. Load Input DEM */
    DEMData dem = {0};
    Timer timer_io, timer_compute;

    timer_start(&timer_io);
    if (dem_load(input_prefix, &dem) != 0) {
        fprintf(stderr, "[ERROR] Failed to load DEM: %s\n", input_prefix);
        return EXIT_FAILURE;
    }
    double load_time_ms = timer_stop_ms(&timer_io);
    printf("[I/O] Loaded DEM (%d x %d = %zu cells, cellsize=%.2fm) in %.3f ms\n",
           dem.rows, dem.cols, (size_t)dem.rows * dem.cols, dem.cellsize, load_time_ms);
    printf("[I/O] Elevation range: %.2f m to %.2f m\n\n", dem.min_elev, dem.max_elev);

    /* 2. Allocate Output Grids */
    DEMData hillshade = {0};
    DEMData slope = {0};
    DEMData aspect = {0};

    dem_allocate(&hillshade, dem.rows, dem.cols, dem.cellsize, -9999.0f);
    dem_allocate(&slope, dem.rows, dem.cols, dem.cellsize, -9999.0f);
    dem_allocate(&aspect, dem.rows, dem.cols, dem.cellsize, -9999.0f);

    /* 3. Compute (Horn's Method) */
    printf("[COMPUTE] Running serial Horn's gradient method...\n");
    printf("  Lighting: Sun Azimuth = %.1f deg (NW), Sun Altitude = %.1f deg\n", 
           sun_azimuth, sun_altitude);

    timer_start(&timer_compute);
    compute_hillshade_slope_aspect_serial(&dem, &hillshade, &slope, &aspect, sun_azimuth, sun_altitude);
    double compute_time_ms = timer_stop_ms(&timer_compute);

    double throughput_mcells_sec = ((double)dem.rows * dem.cols / 1e6) / (compute_time_ms / 1000.0);
    printf("[COMPUTE] Completed in %.6f ms (Throughput: %.2f Million cells/sec)\n\n", 
           compute_time_ms, throughput_mcells_sec);

    /* 4. Save Outputs */
    char hs_path[512], slope_path[512], aspect_path[512];
    snprintf(hs_path, sizeof(hs_path), "%s/hillshade_serial", output_dir);
    snprintf(slope_path, sizeof(slope_path), "%s/slope_serial", output_dir);
    snprintf(aspect_path, sizeof(aspect_path), "%s/aspect_serial", output_dir);

    timer_start(&timer_io);
    dem_save(hs_path, &hillshade);
    dem_save(slope_path, &slope);
    dem_save(aspect_path, &aspect);
    double save_time_ms = timer_stop_ms(&timer_io);

    printf("[I/O] Saved hillshade: %s.bin (Range: %.1f - %.1f)\n", 
           hs_path, hillshade.min_elev, hillshade.max_elev);
    printf("[I/O] Saved slope    : %s.bin (Range: %.1f deg - %.1f deg)\n", 
           slope_path, slope.min_elev, slope.max_elev);
    printf("[I/O] Saved aspect   : %s.bin (Range: %.1f deg - %.1f deg)\n", 
           aspect_path, aspect.min_elev, aspect.max_elev);
    printf("[I/O] Output write time: %.3f ms\n", save_time_ms);

    /* 5. Clean up */
    dem_free(&dem);
    dem_free(&hillshade);
    dem_free(&slope);
    dem_free(&aspect);

    printf("\n====================================================\n");
    printf("[STATUS] Serial execution finished successfully.\n");
    printf("====================================================\n");

    return EXIT_SUCCESS;
}

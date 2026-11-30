#include <stdio.h>
#include <stdlib.h>
#include "../common/dem_io.h"
#include "../common/timer.h"
#include "../common/hillshade_gpu.h"

#define REPETITIONS_DEFAULT 100
#define HILLSHADE_PI 3.14159265358979323846
#define DEG_TO_RAD(degrees) ((float)((degrees) * (HILLSHADE_PI / 180.0)))

#ifdef _OPENACC
#pragma acc routine seq
#endif
static int clamp_int(int value, int lower, int upper) {
    return value < lower ? lower : (value > upper ? upper : value);
}

int main(int argc, char **argv) {
    if (argc < 3 || argc > 4) {
        fprintf(stderr, "usage: hillshade_acc <input-prefix> <output-prefix> [repetitions]\n");
        return EXIT_FAILURE;
    }

    int repetitions = argc == 4 ? atoi(argv[3]) : REPETITIONS_DEFAULT;
    if (repetitions < 1) {
        fprintf(stderr, "repetitions must be positive\n");
        return EXIT_FAILURE;
    }

    DEMData dem = {0};
    DEMData output = {0};
    if (dem_load(argv[1], &dem) != 0) return EXIT_FAILURE;
    if (dem.rows < 3 || dem.cols < 3) {
        fprintf(stderr, "hillshade requires at least a 3x3 elevation grid\n");
        dem_free(&dem);
        return EXIT_FAILURE;
    }
    dem_allocate(&output, dem.rows, dem.cols, dem.cellsize, dem.nodata);

    int rows = dem.rows;
    int cols = dem.cols;
    size_t cells = (size_t)rows * (size_t)cols;
    const float *input = dem.data;
    float *result = output.data;
    float zenith_rad = DEG_TO_RAD(90.0f - 45.0f);
    float azimuth_rad = DEG_TO_RAD(315.0f);
    float inv_8_cellsize = 1.0f / (8.0f * dem.cellsize);
    float cos_zenith = cosf(zenith_rad);
    float sin_zenith = sinf(zenith_rad);
    Timer timer;

    #pragma acc enter data create(input[0:cells], result[0:cells])

    timer_start(&timer);
    #pragma acc update device(input[0:cells])
    double h2d_ms = timer_stop_ms(&timer);

    for (int warmup = 0; warmup < 5; warmup++) {
        #pragma acc parallel loop collapse(2) present(input[0:cells], result[0:cells])
        for (int row = 0; row < rows; row++) {
            for (int col = 0; col < cols; col++) {
                int sample_row = clamp_int(row, 1, rows - 2);
                int sample_col = clamp_int(col, 1, cols - 2);
                const float *center = input + sample_row * cols + sample_col;
                result[row * cols + col] = hillshade_gpu_cell(
                    center, cols, inv_8_cellsize, cos_zenith,
                    sin_zenith, azimuth_rad
                );
            }
        }
    }
    #pragma acc wait

    timer_start(&timer);
    for (int repetition = 0; repetition < repetitions; repetition++) {
        #pragma acc parallel loop collapse(2) present(input[0:cells], result[0:cells])
        for (int row = 0; row < rows; row++) {
            for (int col = 0; col < cols; col++) {
                int sample_row = clamp_int(row, 1, rows - 2);
                int sample_col = clamp_int(col, 1, cols - 2);
                const float *center = input + sample_row * cols + sample_col;
                result[row * cols + col] = hillshade_gpu_cell(
                    center, cols, inv_8_cellsize, cos_zenith,
                    sin_zenith, azimuth_rad
                );
            }
        }
    }
    double kernel_ms = timer_stop_ms(&timer) / (double)repetitions;

    timer_start(&timer);
    #pragma acc update self(result[0:cells])
    double d2h_ms = timer_stop_ms(&timer);
    #pragma acc exit data delete(input[0:cells], result[0:cells])

    if (dem_save(argv[2], &output) != 0) return EXIT_FAILURE;
    printf("RESULT workload=hillshade impl=openacc repetitions=%d "
           "kernel_ms=%.6f h2d_ms=%.6f d2h_ms=%.6f compute_transfer_ms=%.6f\n",
           repetitions, kernel_ms, h2d_ms, d2h_ms, kernel_ms + h2d_ms + d2h_ms);

    dem_free(&dem);
    dem_free(&output);
    return EXIT_SUCCESS;
}

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <cuda_runtime.h>
#include "../common/dem_io.h"
#include "../common/error_check.h"
#include "../common/hillshade_gpu.h"

#define REPETITIONS_DEFAULT 100
#define HILLSHADE_PI 3.14159265358979323846
#define DEG_TO_RAD(degrees) ((float)((degrees) * (HILLSHADE_PI / 180.0)))

__constant__ float device_inv_8_cellsize;
__constant__ float device_cos_zenith;
__constant__ float device_sin_zenith;
__constant__ float device_azimuth_rad;

__device__ static int clamp_int(int value, int lower, int upper) {
    return value < lower ? lower : (value > upper ? upper : value);
}

__global__ void hillshade_global_kernel(
    const float *input, float *output, int rows, int cols
) {
    int col = blockIdx.x * blockDim.x + threadIdx.x;
    int row = blockIdx.y * blockDim.y + threadIdx.y;
    if (row >= rows || col >= cols) return;

    int sample_row = clamp_int(row, 1, rows - 2);
    int sample_col = clamp_int(col, 1, cols - 2);
    const float *center = input + sample_row * cols + sample_col;
    output[row * cols + col] = hillshade_gpu_cell(
        center, cols, device_inv_8_cellsize, device_cos_zenith,
        device_sin_zenith, device_azimuth_rad
    );
}

__global__ void hillshade_shared_kernel(
    const float *input, float *output, int rows, int cols
) {
    extern __shared__ float tile[];
    int tile_width = blockDim.x + 2;
    int tile_rows = blockDim.y + 2;
    int tile_cells = tile_width * tile_rows;
    int row_origin = blockIdx.y * blockDim.y - 1;
    int col_origin = blockIdx.x * blockDim.x - 1;
    int thread_id = threadIdx.y * blockDim.x + threadIdx.x;
    int thread_count = blockDim.x * blockDim.y;

    for (int index = thread_id; index < tile_cells; index += thread_count) {
        int tile_row = index / tile_width;
        int tile_col = index % tile_width;
        int global_row = clamp_int(row_origin + tile_row, 0, rows - 1);
        int global_col = clamp_int(col_origin + tile_col, 0, cols - 1);
        tile[index] = input[global_row * cols + global_col];
    }
    __syncthreads();

    int row = blockIdx.y * blockDim.y + threadIdx.y;
    int col = blockIdx.x * blockDim.x + threadIdx.x;
    if (row >= rows || col >= cols) return;

    int sample_row = clamp_int(row, 1, rows - 2);
    int sample_col = clamp_int(col, 1, cols - 2);
    int tile_row = sample_row - row_origin;
    int tile_col = sample_col - col_origin;
    const float *center = tile + tile_row * tile_width + tile_col;
    output[row * cols + col] = hillshade_gpu_cell(
        center, tile_width, device_inv_8_cellsize, device_cos_zenith,
        device_sin_zenith, device_azimuth_rad
    );
}

static float elapsed_ms(cudaEvent_t start, cudaEvent_t stop) {
    float milliseconds = 0.0f;
    CUDA_CHECK(cudaEventElapsedTime(&milliseconds, start, stop));
    return milliseconds;
}

int main(int argc, char **argv) {
    if (argc < 5 || argc > 6) {
        fprintf(stderr,
                "usage: hillshade_cuda <input-prefix> <output-prefix> "
                "<global|shared> <block-side> [repetitions]\n");
        return EXIT_FAILURE;
    }

    int use_shared = strcmp(argv[3], "shared") == 0;
    int block_side = atoi(argv[4]);
    int repetitions = argc == 6 ? atoi(argv[5]) : REPETITIONS_DEFAULT;
    if ((!use_shared && strcmp(argv[3], "global") != 0) ||
        (block_side != 8 && block_side != 16 && block_side != 32) ||
        repetitions < 1) {
        fprintf(stderr, "variant must be global/shared, block side 8/16/32, "
                        "and repetitions must be positive\n");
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

    size_t bytes = (size_t)dem.rows * dem.cols * sizeof(float);
    float *device_input = NULL;
    float *device_output = NULL;
    float *pinned_input = NULL;
    float *pinned_output = NULL;
    CUDA_CHECK(cudaMalloc(&device_input, bytes));
    CUDA_CHECK(cudaMalloc(&device_output, bytes));
    CUDA_CHECK(cudaHostAlloc(
        reinterpret_cast<void **>(&pinned_input), bytes, cudaHostAllocDefault
    ));
    CUDA_CHECK(cudaHostAlloc(
        reinterpret_cast<void **>(&pinned_output), bytes, cudaHostAllocDefault
    ));
    memcpy(pinned_input, dem.data, bytes);

    float zenith_rad = DEG_TO_RAD(90.0f - 45.0f);
    float azimuth_rad = DEG_TO_RAD(315.0f);
    float inv_8_cellsize = 1.0f / (8.0f * dem.cellsize);
    float cos_zenith = cosf(zenith_rad);
    float sin_zenith = sinf(zenith_rad);
    CUDA_CHECK(cudaMemcpyToSymbol(device_inv_8_cellsize, &inv_8_cellsize, sizeof(float)));
    CUDA_CHECK(cudaMemcpyToSymbol(device_cos_zenith, &cos_zenith, sizeof(float)));
    CUDA_CHECK(cudaMemcpyToSymbol(device_sin_zenith, &sin_zenith, sizeof(float)));
    CUDA_CHECK(cudaMemcpyToSymbol(device_azimuth_rad, &azimuth_rad, sizeof(float)));

    dim3 block((unsigned int)block_side, (unsigned int)block_side);
    dim3 grid(
        (unsigned int)((dem.cols + block_side - 1) / block_side),
        (unsigned int)((dem.rows + block_side - 1) / block_side)
    );
    size_t shared_bytes = use_shared
        ? (size_t)(block_side + 2) * (size_t)(block_side + 2) * sizeof(float)
        : 0;

    cudaEvent_t start, stop;
    CUDA_CHECK(cudaEventCreate(&start));
    CUDA_CHECK(cudaEventCreate(&stop));

    CUDA_CHECK(cudaEventRecord(start));
    CUDA_CHECK(cudaMemcpyAsync(device_input, pinned_input, bytes, cudaMemcpyHostToDevice));
    CUDA_CHECK(cudaEventRecord(stop));
    CUDA_CHECK(cudaEventSynchronize(stop));
    float h2d_ms = elapsed_ms(start, stop);

    for (int i = 0; i < 5; i++) {
        if (use_shared) {
            hillshade_shared_kernel<<<grid, block, shared_bytes>>>(
                device_input, device_output, dem.rows, dem.cols
            );
        } else {
            hillshade_global_kernel<<<grid, block>>>(
                device_input, device_output, dem.rows, dem.cols
            );
        }
    }
    CUDA_CHECK_KERNEL();

    CUDA_CHECK(cudaEventRecord(start));
    for (int i = 0; i < repetitions; i++) {
        if (use_shared) {
            hillshade_shared_kernel<<<grid, block, shared_bytes>>>(
                device_input, device_output, dem.rows, dem.cols
            );
        } else {
            hillshade_global_kernel<<<grid, block>>>(
                device_input, device_output, dem.rows, dem.cols
            );
        }
    }
    CUDA_CHECK(cudaEventRecord(stop));
    CUDA_CHECK(cudaEventSynchronize(stop));
    float kernel_ms = elapsed_ms(start, stop) / (float)repetitions;

    CUDA_CHECK(cudaEventRecord(start));
    CUDA_CHECK(cudaMemcpyAsync(pinned_output, device_output, bytes, cudaMemcpyDeviceToHost));
    CUDA_CHECK(cudaEventRecord(stop));
    CUDA_CHECK(cudaEventSynchronize(stop));
    float d2h_ms = elapsed_ms(start, stop);
    memcpy(output.data, pinned_output, bytes);

    if (dem_save(argv[2], &output) != 0) return EXIT_FAILURE;
    printf("RESULT workload=hillshade impl=cuda variant=%s block=%d repetitions=%d "
           "kernel_ms=%.6f h2d_ms=%.6f d2h_ms=%.6f compute_transfer_ms=%.6f\n",
           argv[3], block_side, repetitions, kernel_ms, h2d_ms, d2h_ms,
           kernel_ms + h2d_ms + d2h_ms);

    CUDA_CHECK(cudaEventDestroy(start));
    CUDA_CHECK(cudaEventDestroy(stop));
    CUDA_CHECK(cudaFree(device_input));
    CUDA_CHECK(cudaFree(device_output));
    CUDA_CHECK(cudaFreeHost(pinned_input));
    CUDA_CHECK(cudaFreeHost(pinned_output));
    dem_free(&dem);
    dem_free(&output);
    return EXIT_SUCCESS;
}

#ifndef ERROR_CHECK_H
#define ERROR_CHECK_H

#include <stdio.h>
#include <stdlib.h>

/**
 * error_check.h
 * Provides defensive macros for memory allocation, file operations, 
 * boundary assertions, and optional CUDA runtime error checking.
 */

/* Check dynamic memory allocation */
#define CHECK_MALLOC(ptr, size_bytes) do { \
    if ((ptr) == NULL) { \
        fprintf(stderr, "[ERROR] Memory allocation failed (%zu bytes) at %s:%d in %s\n", \
                (size_t)(size_bytes), __FILE__, __LINE__, __func__); \
        exit(EXIT_FAILURE); \
    } \
} while(0)

/* Check file pointer validity */
#define CHECK_FILE(fp, filepath) do { \
    if ((fp) == NULL) { \
        fprintf(stderr, "[ERROR] Failed to open file '%s' at %s:%d in %s\n", \
                (filepath), __FILE__, __LINE__, __func__); \
        exit(EXIT_FAILURE); \
    } \
} while(0)

/* Assert grid dimensions are positive */
#define CHECK_DIMENSIONS(rows, cols) do { \
    if ((rows) <= 0 || (cols) <= 0) { \
        fprintf(stderr, "[ERROR] Invalid grid dimensions (%d x %d) at %s:%d in %s\n", \
                (rows), (cols), __FILE__, __LINE__, __func__); \
        exit(EXIT_FAILURE); \
    } \
} while(0)

/* CUDA Error Checking Macros (Active only when compiled by nvcc) */
#ifdef __CUDACC__
#include <cuda_runtime.h>

#define CUDA_CHECK(call) do { \
    cudaError_t err = (call); \
    if (err != cudaSuccess) { \
        fprintf(stderr, "[CUDA ERROR] %s failed with code %d (%s) at %s:%d\n", \
                #call, err, cudaGetErrorString(err), __FILE__, __LINE__); \
        exit(EXIT_FAILURE); \
    } \
} while(0)

#define CUDA_CHECK_KERNEL() do { \
    cudaError_t err = cudaGetLastError(); \
    if (err != cudaSuccess) { \
        fprintf(stderr, "[CUDA KERNEL ERROR] Kernel launch failed with code %d (%s) at %s:%d\n", \
                err, cudaGetErrorString(err), __FILE__, __LINE__); \
        exit(EXIT_FAILURE); \
    } \
    err = cudaDeviceSynchronize(); \
    if (err != cudaSuccess) { \
        fprintf(stderr, "[CUDA SYNC ERROR] Kernel execution failed with code %d (%s) at %s:%d\n", \
                err, cudaGetErrorString(err), __FILE__, __LINE__); \
        exit(EXIT_FAILURE); \
    } \
} while(0)
#endif /* __CUDACC__ */

#endif /* ERROR_CHECK_H */

#ifndef HILLSHADE_GPU_H
#define HILLSHADE_GPU_H

#include <math.h>

#ifdef __CUDACC__
#define HILLSHADE_HOST_DEVICE __host__ __device__
#else
#define HILLSHADE_HOST_DEVICE
#endif

#ifdef _OPENACC
#pragma acc routine seq
#endif
static inline HILLSHADE_HOST_DEVICE float hillshade_gpu_cell(
    const float *center,
    int stride,
    float inv_8_cellsize,
    float cos_zenith,
    float sin_zenith,
    float azimuth_rad
) {
    float a = center[-stride - 1];
    float b = center[-stride];
    float c = center[-stride + 1];
    float d = center[-1];
    float f = center[1];
    float g = center[stride - 1];
    float h = center[stride];
    float i = center[stride + 1];

    float dzdx = ((c + 2.0f * f + i) - (a + 2.0f * d + g)) * inv_8_cellsize;
    float dzdy = ((g + 2.0f * h + i) - (a + 2.0f * b + c)) * inv_8_cellsize;
    float slope_rad = atanf(sqrtf(dzdx * dzdx + dzdy * dzdy));

    float aspect_rad = 0.0f;
    if (dzdx != 0.0f || dzdy != 0.0f) {
        aspect_rad = atan2f(dzdy, -dzdx);
        if (aspect_rad < 0.0f) {
            aspect_rad += 2.0f * (float)3.14159265358979323846;
        }
    }

    float cos_factor = cosf(azimuth_rad - aspect_rad);
    float hillshade = 255.0f * (
        cos_zenith * cosf(slope_rad) +
        sin_zenith * sinf(slope_rad) * cos_factor
    );
    if (hillshade < 0.0f) hillshade = 0.0f;
    if (hillshade > 255.0f) hillshade = 255.0f;
    return hillshade;
}

#undef HILLSHADE_HOST_DEVICE

#endif

#include <mpi.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "../common/dem_io.h"

#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif

#define DEG_TO_RAD(d) ((float)((d) * (M_PI / 180.0)))
#define RAD_TO_DEG(r) ((float)((r) * (180.0 / M_PI)))

static void compute_strip_rows(
    int total_rows,
    int rank,
    int world_size,
    int *out_start_row,
    int *out_local_rows
) {
    int base = total_rows / world_size;
    int rem = total_rows % world_size;
    int start = rank * base + (rank < rem ? rank : rem);
    int count = base + (rank < rem ? 1 : 0);
    *out_start_row = start;
    *out_local_rows = count;
}

int main(int argc, char *argv[]) {
    MPI_Init(&argc, &argv);

    int rank = 0;
    int world_size = 1;
    MPI_Comm_rank(MPI_COMM_WORLD, &rank);
    MPI_Comm_size(MPI_COMM_WORLD, &world_size);

    const char *input_prefix = argc > 1 ? argv[1] : "terrain-analysis/data/processed/kodagu_512x512";
    const char *output_dir = argc > 2 ? argv[2] : "terrain-analysis/results/outputs";
    float sun_azimuth = argc > 3 ? (float)atof(argv[3]) : 315.0f;
    float sun_altitude = argc > 4 ? (float)atof(argv[4]) : 45.0f;

    DEMData dem = {0};
    int dims[2] = {0, 0};
    float params[3] = {0.0f, sun_azimuth, sun_altitude};
    int load_ok = 1;

    if (rank == 0) {
        printf("====================================================\n");
        printf("[MODULE 1: MPI] Hillshade, Slope, and Aspect\n");
        printf("====================================================\n");
        printf("Input DEM prefix : %s\n", input_prefix);
        printf("Output directory : %s\n", output_dir);
        printf("MPI Ranks        : %d\n\n", world_size);

        if (dem_load(input_prefix, &dem) != 0) {
            fprintf(stderr, "[ERROR] Failed to load DEM: %s\n", input_prefix);
            load_ok = 0;
        } else {
            dims[0] = dem.rows;
            dims[1] = dem.cols;
            params[0] = dem.cellsize;
        }
    }

    MPI_Bcast(&load_ok, 1, MPI_INT, 0, MPI_COMM_WORLD);
    if (!load_ok) {
        MPI_Finalize();
        return EXIT_FAILURE;
    }

    MPI_Bcast(dims, 2, MPI_INT, 0, MPI_COMM_WORLD);
    MPI_Bcast(params, 3, MPI_FLOAT, 0, MPI_COMM_WORLD);

    int rows = dims[0];
    int cols = dims[1];
    float cellsize = params[0];
    sun_azimuth = params[1];
    sun_altitude = params[2];

    if (rows < 3 || cols < 3) {
        if (rank == 0) {
            fprintf(stderr, "[ERROR] DEM must be at least 3x3 for MPI hillshade.\n");
            dem_free(&dem);
        }
        MPI_Finalize();
        return EXIT_FAILURE;
    }

    int start_row = 0;
    int local_rows = 0;
    compute_strip_rows(rows, rank, world_size, &start_row, &local_rows);

    int *sendcounts = NULL;
    int *displs = NULL;
    if (rank == 0) {
        sendcounts = (int *)malloc((size_t)world_size * sizeof(int));
        displs = (int *)malloc((size_t)world_size * sizeof(int));
        for (int r = 0; r < world_size; r++) {
            int r_start = 0, r_count = 0;
            compute_strip_rows(rows, r, world_size, &r_start, &r_count);
            sendcounts[r] = r_count * cols;
            displs[r] = r_start * cols;
        }
    }

    /* Local buffer holds 1 top halo row + local_rows + 1 bottom halo row */
    size_t strip_elems = (size_t)(local_rows + 2) * (size_t)cols;
    float *local_dem = (float *)calloc(strip_elems > 0 ? strip_elems : 1, sizeof(float));
    float *local_hs = (float *)calloc((size_t)(local_rows > 0 ? local_rows : 1) * (size_t)cols, sizeof(float));
    float *local_sl = (float *)calloc((size_t)(local_rows > 0 ? local_rows : 1) * (size_t)cols, sizeof(float));
    float *local_as = (float *)calloc((size_t)(local_rows > 0 ? local_rows : 1) * (size_t)cols, sizeof(float));

    MPI_Scatterv(
        rank == 0 ? dem.data : NULL,
        sendcounts,
        displs,
        MPI_FLOAT,
        local_dem + cols,
        local_rows * cols,
        MPI_FLOAT,
        0,
        MPI_COMM_WORLD
    );

    DEMData hillshade = {0}, slope = {0}, aspect = {0};
    if (rank == 0) {
        dem_allocate(&hillshade, rows, cols, cellsize, -9999.0f);
        dem_allocate(&slope, rows, cols, cellsize, -9999.0f);
        dem_allocate(&aspect, rows, cols, cellsize, -9999.0f);
    }

    MPI_Barrier(MPI_COMM_WORLD);
    double t_start = MPI_Wtime();

    /* Exchange 1-row top and bottom halos with neighboring ranks that own rows */
    int prev_rank = MPI_PROC_NULL;
    for (int r = rank - 1; r >= 0; r--) {
        int s, cnt;
        compute_strip_rows(rows, r, world_size, &s, &cnt);
        if (cnt > 0) {
            prev_rank = r;
            break;
        }
    }
    int next_rank = MPI_PROC_NULL;
    for (int r = rank + 1; r < world_size; r++) {
        int s, cnt;
        compute_strip_rows(rows, r, world_size, &s, &cnt);
        if (cnt > 0) {
            next_rank = r;
            break;
        }
    }

    if (local_rows > 0) {
        /* Send top owned row to prev_rank, receive bottom halo from next_rank */
        MPI_Sendrecv(
            local_dem + cols,
            cols,
            MPI_FLOAT,
            prev_rank,
            0,
            local_dem + (size_t)(local_rows + 1) * cols,
            cols,
            MPI_FLOAT,
            next_rank,
            0,
            MPI_COMM_WORLD,
            MPI_STATUS_IGNORE
        );
        /* Send bottom owned row to next_rank, receive top halo from prev_rank */
        MPI_Sendrecv(
            local_dem + (size_t)local_rows * cols,
            cols,
            MPI_FLOAT,
            next_rank,
            1,
            local_dem,
            cols,
            MPI_FLOAT,
            prev_rank,
            1,
            MPI_COMM_WORLD,
            MPI_STATUS_IGNORE
        );
    } else {
        MPI_Sendrecv(NULL, 0, MPI_FLOAT, MPI_PROC_NULL, 0, NULL, 0, MPI_FLOAT, MPI_PROC_NULL, 0, MPI_COMM_WORLD, MPI_STATUS_IGNORE);
        MPI_Sendrecv(NULL, 0, MPI_FLOAT, MPI_PROC_NULL, 1, NULL, 0, MPI_FLOAT, MPI_PROC_NULL, 1, MPI_COMM_WORLD, MPI_STATUS_IGNORE);
    }

    float zenith_rad = DEG_TO_RAD(90.0f - sun_altitude);
    float azimuth_rad = DEG_TO_RAD(sun_azimuth);
    float cos_zenith = cosf(zenith_rad);
    float sin_zenith = sinf(zenith_rad);
    float inv_8_cellsize = 1.0f / (8.0f * cellsize);

    for (int lr = 0; lr < local_rows; lr++) {
        int global_r = start_row + lr;
        if (global_r == 0 || global_r == rows - 1) {
            continue;
        }
        int buf_r = lr + 1;
        for (int c = 1; c < cols - 1; c++) {
            float a = local_dem[(size_t)(buf_r - 1) * cols + (c - 1)];
            float b = local_dem[(size_t)(buf_r - 1) * cols + c];
            float c_val = local_dem[(size_t)(buf_r - 1) * cols + (c + 1)];

            float d = local_dem[(size_t)buf_r * cols + (c - 1)];
            float f = local_dem[(size_t)buf_r * cols + (c + 1)];

            float g = local_dem[(size_t)(buf_r + 1) * cols + (c - 1)];
            float h = local_dem[(size_t)(buf_r + 1) * cols + c];
            float i = local_dem[(size_t)(buf_r + 1) * cols + (c + 1)];

            float dzdx = ((c_val + 2.0f * f + i) - (a + 2.0f * d + g)) * inv_8_cellsize;
            float dzdy = ((g + 2.0f * h + i) - (a + 2.0f * b + c_val)) * inv_8_cellsize;

            float grad_sq = dzdx * dzdx + dzdy * dzdy;
            float slope_rad = atanf(sqrtf(grad_sq));
            float slope_deg = RAD_TO_DEG(slope_rad);

            float aspect_rad = 0.0f;
            if (dzdx != 0.0f || dzdy != 0.0f) {
                aspect_rad = atan2f(dzdy, -dzdx);
                if (aspect_rad < 0.0f) {
                    aspect_rad += 2.0f * (float)M_PI;
                }
            }
            float aspect_deg = RAD_TO_DEG(aspect_rad);

            float cos_factor = cosf(azimuth_rad - aspect_rad);
            float hs = 255.0f * (cos_zenith * cosf(slope_rad) + sin_zenith * sinf(slope_rad) * cos_factor);
            if (hs < 0.0f) hs = 0.0f;
            if (hs > 255.0f) hs = 255.0f;

            local_hs[(size_t)lr * cols + c] = hs;
            local_sl[(size_t)lr * cols + c] = slope_deg;
            local_as[(size_t)lr * cols + c] = aspect_deg;
        }
    }

    MPI_Gatherv(
        local_hs,
        local_rows * cols,
        MPI_FLOAT,
        rank == 0 ? hillshade.data : NULL,
        sendcounts,
        displs,
        MPI_FLOAT,
        0,
        MPI_COMM_WORLD
    );
    MPI_Gatherv(
        local_sl,
        local_rows * cols,
        MPI_FLOAT,
        rank == 0 ? slope.data : NULL,
        sendcounts,
        displs,
        MPI_FLOAT,
        0,
        MPI_COMM_WORLD
    );
    MPI_Gatherv(
        local_as,
        local_rows * cols,
        MPI_FLOAT,
        rank == 0 ? aspect.data : NULL,
        sendcounts,
        displs,
        MPI_FLOAT,
        0,
        MPI_COMM_WORLD
    );

    if (rank == 0) {
        /* Replicate boundary cells identically to serial/hillshade.c */
        for (int c = 0; c < cols; c++) {
            dem_set(&hillshade, 0, c, dem_get(&hillshade, 1, c));
            dem_set(&slope, 0, c, dem_get(&slope, 1, c));
            dem_set(&aspect, 0, c, dem_get(&aspect, 1, c));

            dem_set(&hillshade, rows - 1, c, dem_get(&hillshade, rows - 2, c));
            dem_set(&slope, rows - 1, c, dem_get(&slope, rows - 2, c));
            dem_set(&aspect, rows - 1, c, dem_get(&aspect, rows - 2, c));
        }
        for (int r = 0; r < rows; r++) {
            dem_set(&hillshade, r, 0, dem_get(&hillshade, r, 1));
            dem_set(&slope, r, 0, dem_get(&slope, r, 1));
            dem_set(&aspect, r, 0, dem_get(&aspect, r, 1));

            dem_set(&hillshade, r, cols - 1, dem_get(&hillshade, r, cols - 2));
            dem_set(&slope, r, cols - 1, dem_get(&slope, r, cols - 2));
            dem_set(&aspect, r, cols - 1, dem_get(&aspect, r, cols - 2));
        }
    }

    MPI_Barrier(MPI_COMM_WORLD);
    double compute_time_ms = (MPI_Wtime() - t_start) * 1000.0;

    if (rank == 0) {
        double throughput_mcells_sec = ((double)rows * cols / 1e6) / (compute_time_ms / 1000.0);
        printf("[COMPUTE] Completed in %.6f ms (Ranks: %d, Throughput: %.2f Million cells/sec)\n\n",
               compute_time_ms, world_size, throughput_mcells_sec);

        char hs_path[512], slope_path[512], aspect_path[512];
        snprintf(hs_path, sizeof(hs_path), "%s/hillshade_mpi", output_dir);
        snprintf(slope_path, sizeof(slope_path), "%s/slope_mpi", output_dir);
        snprintf(aspect_path, sizeof(aspect_path), "%s/aspect_mpi", output_dir);

        dem_save(hs_path, &hillshade);
        dem_save(slope_path, &slope);
        dem_save(aspect_path, &aspect);

        dem_free(&dem);
        dem_free(&hillshade);
        dem_free(&slope);
        dem_free(&aspect);
        free(sendcounts);
        free(displs);
    }

    free(local_dem);
    free(local_hs);
    free(local_sl);
    free(local_as);

    MPI_Finalize();
    return EXIT_SUCCESS;
}

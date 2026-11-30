#ifndef DEM_IO_H
#define DEM_IO_H

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include "error_check.h"

/**
 * dem_io.h
 * Unified Digital Elevation Model (DEM) data structure and binary I/O routines.
 * Designed for seamless interoperability between Python and C/C++/CUDA.
 */

typedef struct {
    int rows;
    int cols;
    float cellsize;    /* Grid cell resolution in meters (e.g. 30.0f) */
    float nodata;      /* Sentinel value for missing/invalid data (e.g. -9999.0f) */
    float min_elev;    /* Minimum valid elevation in meters */
    float max_elev;    /* Maximum valid elevation in meters */
    float *data;       /* Contiguous 1D row-major float32 array of size rows * cols */
} DEMData;

/* Allocate DEM memory */
static inline int dem_allocate(DEMData *dem, int rows, int cols, float cellsize, float nodata) {
    CHECK_DIMENSIONS(rows, cols);
    dem->rows = rows;
    dem->cols = cols;
    dem->cellsize = cellsize;
    dem->nodata = nodata;
    dem->min_elev = 0.0f;
    dem->max_elev = 0.0f;
    
    size_t total_cells = (size_t)rows * cols;
    dem->data = (float *)malloc(total_cells * sizeof(float));
    CHECK_MALLOC(dem->data, total_cells * sizeof(float));
    
    return 0;
}

/* Free DEM memory */
static inline void dem_free(DEMData *dem) {
    if (dem && dem->data) {
        free(dem->data);
        dem->data = NULL;
    }
    if (dem) {
        dem->rows = 0;
        dem->cols = 0;
    }
}

/* Read metadata (.meta) descriptor */
static inline int dem_read_meta(const char *meta_path, DEMData *dem) {
    FILE *fp = fopen(meta_path, "r");
    CHECK_FILE(fp, meta_path);

    dem->rows = 0;
    dem->cols = 0;
    dem->cellsize = 30.0f;
    dem->nodata = -9999.0f;
    dem->min_elev = 0.0f;
    dem->max_elev = 0.0f;

    char line[256];
    while (fgets(line, sizeof(line), fp)) {
        if (sscanf(line, "rows=%d", &dem->rows) == 1) continue;
        if (sscanf(line, "cols=%d", &dem->cols) == 1) continue;
        if (sscanf(line, "cellsize=%f", &dem->cellsize) == 1) continue;
        if (sscanf(line, "nodata=%f", &dem->nodata) == 1) continue;
        if (sscanf(line, "min_elev=%f", &dem->min_elev) == 1) continue;
        if (sscanf(line, "max_elev=%f", &dem->max_elev) == 1) continue;
    }
    fclose(fp);

    CHECK_DIMENSIONS(dem->rows, dem->cols);
    return 0;
}

/* Write metadata (.meta) descriptor */
static inline int dem_write_meta(const char *meta_path, const DEMData *dem) {
    FILE *fp = fopen(meta_path, "w");
    CHECK_FILE(fp, meta_path);

    fprintf(fp, "rows=%d\n", dem->rows);
    fprintf(fp, "cols=%d\n", dem->cols);
    fprintf(fp, "cellsize=%.2f\n", dem->cellsize);
    fprintf(fp, "nodata=%.1f\n", dem->nodata);
    fprintf(fp, "min_elev=%.2f\n", dem->min_elev);
    fprintf(fp, "max_elev=%.2f\n", dem->max_elev);

    fclose(fp);
    return 0;
}

/* Read raw binary float32 grid */
static inline int dem_read_bin(const char *bin_path, DEMData *dem) {
    if (!dem->data) {
        size_t total_cells = (size_t)dem->rows * dem->cols;
        dem->data = (float *)malloc(total_cells * sizeof(float));
        CHECK_MALLOC(dem->data, total_cells * sizeof(float));
    }

    FILE *fp = fopen(bin_path, "rb");
    CHECK_FILE(fp, bin_path);

    size_t total_cells = (size_t)dem->rows * dem->cols;
    size_t read_cells = fread(dem->data, sizeof(float), total_cells, fp);
    fclose(fp);

    if (read_cells != total_cells) {
        fprintf(stderr, "[ERROR] Expected %zu cells in '%s', read %zu\n", total_cells, bin_path, read_cells);
        return -1;
    }
    return 0;
}

/* Write raw binary float32 grid */
static inline int dem_write_bin(const char *bin_path, const DEMData *dem) {
    if (!dem->data) {
        fprintf(stderr, "[ERROR] Null data pointer in dem_write_bin for '%s'\n", bin_path);
        return -1;
    }

    FILE *fp = fopen(bin_path, "wb");
    CHECK_FILE(fp, bin_path);

    size_t total_cells = (size_t)dem->rows * dem->cols;
    size_t written_cells = fwrite(dem->data, sizeof(float), total_cells, fp);
    fclose(fp);

    if (written_cells != total_cells) {
        fprintf(stderr, "[ERROR] Expected to write %zu cells to '%s', wrote %zu\n", total_cells, bin_path, written_cells);
        return -1;
    }
    return 0;
}

/* Compute elevation min/max statistics */
static inline void dem_compute_stats(DEMData *dem) {
    if (!dem->data || dem->rows <= 0 || dem->cols <= 0) return;

    size_t total_cells = (size_t)dem->rows * dem->cols;
    float min_val = 1e30f;
    float max_val = -1e30f;

    for (size_t i = 0; i < total_cells; i++) {
        float v = dem->data[i];
        if (v != dem->nodata && !isnan(v)) {
            if (v < min_val) min_val = v;
            if (v > max_val) max_val = v;
        }
    }

    dem->min_elev = (min_val < 1e29f) ? min_val : 0.0f;
    dem->max_elev = (max_val > -1e29f) ? max_val : 0.0f;
}

/**
 * Convenient all-in-one loader:
 * Given prefix "data/processed/synthetic_128x128",
 * loads "<prefix>.meta" and "<prefix>.bin".
 */
static inline int dem_load(const char *prefix, DEMData *dem) {
    char meta_path[512];
    char bin_path[512];
    snprintf(meta_path, sizeof(meta_path), "%s.meta", prefix);
    snprintf(bin_path, sizeof(bin_path), "%s.bin", prefix);

    if (dem_read_meta(meta_path, dem) != 0) return -1;
    if (dem_read_bin(bin_path, dem) != 0) return -1;
    return 0;
}

/**
 * Convenient all-in-one saver:
 * Given prefix "results/outputs/hillshade_serial",
 * writes "<prefix>.meta" and "<prefix>.bin".
 */
static inline int dem_save(const char *prefix, DEMData *dem) {
    dem_compute_stats(dem);
    char meta_path[512];
    char bin_path[512];
    snprintf(meta_path, sizeof(meta_path), "%s.meta", prefix);
    snprintf(bin_path, sizeof(bin_path), "%s.bin", prefix);

    if (dem_write_meta(meta_path, dem) != 0) return -1;
    if (dem_write_bin(bin_path, dem) != 0) return -1;
    return 0;
}

/* Fast 2D array indexing helper: cell(dem, row, col) */
static inline float dem_get(const DEMData *dem, int r, int c) {
    return dem->data[r * dem->cols + c];
}

static inline void dem_set(DEMData *dem, int r, int c, float val) {
    dem->data[r * dem->cols + c] = val;
}

#endif /* DEM_IO_H */

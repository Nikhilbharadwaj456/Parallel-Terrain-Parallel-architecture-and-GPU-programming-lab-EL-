#ifndef TIMER_H
#define TIMER_H

/**
 * timer.h
 * High-resolution cross-platform microsecond timer.
 * Automatically selects Windows QPC, POSIX clock_gettime, or OpenMP omp_get_wtime.
 */

#if defined(_WIN32)
#include <windows.h>

typedef struct {
    LARGE_INTEGER frequency;
    LARGE_INTEGER start_time;
    LARGE_INTEGER stop_time;
} Timer;

static inline void timer_start(Timer *t) {
    QueryPerformanceFrequency(&t->frequency);
    QueryPerformanceCounter(&t->start_time);
}

static inline double timer_stop_s(Timer *t) {
    QueryPerformanceCounter(&t->stop_time);
    return (double)(t->stop_time.QuadPart - t->start_time.QuadPart) / (double)t->frequency.QuadPart;
}

static inline double timer_stop_ms(Timer *t) {
    return timer_stop_s(t) * 1000.0;
}

#elif defined(_OPENMP)
#include <omp.h>

typedef struct {
    double start_time;
    double stop_time;
} Timer;

static inline void timer_start(Timer *t) {
    t->start_time = omp_get_wtime();
}

static inline double timer_stop_s(Timer *t) {
    t->stop_time = omp_get_wtime();
    return (t->stop_time - t->start_time);
}

static inline double timer_stop_ms(Timer *t) {
    return timer_stop_s(t) * 1000.0;
}

#else
/* Standard POSIX */
#include <time.h>

typedef struct {
    struct timespec start_time;
    struct timespec stop_time;
} Timer;

static inline void timer_start(Timer *t) {
    clock_gettime(CLOCK_MONOTONIC, &t->start_time);
}

static inline double timer_stop_s(Timer *t) {
    clock_gettime(CLOCK_MONOTONIC, &t->stop_time);
    double sec = (double)(t->stop_time.tv_sec - t->start_time.tv_sec);
    double nsec = (double)(t->stop_time.tv_nsec - t->start_time.tv_nsec);
    return sec + nsec * 1e-9;
}

static inline double timer_stop_ms(Timer *t) {
    return timer_stop_s(t) * 1000.0;
}

#endif

#endif /* TIMER_H */

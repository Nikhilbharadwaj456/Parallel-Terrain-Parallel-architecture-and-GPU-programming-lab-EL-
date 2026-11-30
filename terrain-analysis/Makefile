CC = gcc
MPICC ?= mpicc
CFLAGS = -O3 -Wall -Wextra -std=c11 -Icommon
OMPFLAGS ?= -fopenmp
NVCC ?= nvcc
NVCCFLAGS ?= -O3 -std=c++14
ACC ?= nvc
ACCFLAGS ?= -O3 -acc
GPU_ARCH ?= 75
WORKLOADS = hillshade viewshed flood

ifeq ($(OS),Windows_NT)
EXE = .exe
CFLAGS += -D__USE_MINGW_ANSI_STDIO=1
else
EXE =
CFLAGS += -D_POSIX_C_SOURCE=199309L
endif

SERIAL = $(WORKLOADS:%=serial/%_serial$(EXE))
OPENMP = $(WORKLOADS:%=openmp/%_openmp$(EXE))
CUDA_HILLSHADE = cuda/hillshade_cuda$(EXE)
OPENACC_HILLSHADE = openacc/hillshade_acc$(EXE)
MPI_HILLSHADE = mpi/hillshade_mpi$(EXE)

.PHONY: all cpu cuda openacc gpu mpi clean

all cpu: $(SERIAL) $(OPENMP)
	@echo "Serial and OpenMP builds complete."

cuda: $(CUDA_HILLSHADE)

openacc: $(OPENACC_HILLSHADE)

gpu: cuda openacc

serial/%_serial$(EXE): serial/%.c common/dem_io.h common/timer.h common/error_check.h
	$(CC) $(CFLAGS) $< -o $@ -lm

openmp/%_openmp$(EXE): openmp/%.c common/dem_io.h common/timer.h common/error_check.h
	$(CC) $(CFLAGS) $(OMPFLAGS) $< -o $@ -lm

$(CUDA_HILLSHADE): cuda/hillshade.cu common/dem_io.h common/error_check.h common/hillshade_gpu.h
	$(NVCC) $(NVCCFLAGS) -arch=sm_$(GPU_ARCH) -Icommon $< -o $@ -lm

$(OPENACC_HILLSHADE): openacc/hillshade.c common/dem_io.h common/timer.h common/hillshade_gpu.h
	$(ACC) $(ACCFLAGS) -gpu=cc$(GPU_ARCH) -Icommon $< -o $@ -lm

mpi: $(MPI_HILLSHADE)

$(MPI_HILLSHADE): mpi/hillshade.c common/dem_io.h
	$(MPICC) $(CFLAGS) $< -o $@ -lm

clean:
ifeq ($(OS),Windows_NT)
	-cmd /c "del /q serial\*.exe openmp\*.exe mpi\*.exe cuda\*.exe openacc\*.exe"
else
	rm -f serial/hillshade_serial serial/viewshed_serial serial/flood_serial
	rm -f openmp/hillshade_openmp openmp/viewshed_openmp openmp/flood_openmp
	rm -f mpi/hillshade_mpi cuda/hillshade_cuda openacc/hillshade_acc
endif

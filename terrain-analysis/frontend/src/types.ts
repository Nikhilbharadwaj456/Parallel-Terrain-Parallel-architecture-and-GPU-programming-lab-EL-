export interface PresetLocation {
  id: string;
  name: string;
  region: string;
  lat: number;
  lon: number;
  description: string;
}

export interface ResolvedLocation {
  id: string;
  name: string;
  region: string;
  lat: number;
  lon: number;
  biome: string;
  elev_min: number;
  elev_max: number;
  rows: number;
  cols: number;
  highest_cell: [number, number];
  lowest_cell: [number, number];
  dataset: string;
  is_real_copernicus: boolean;
  source_description: string;
  source_resolution: string;
  satellite_provenance: string;
  cell_size_m: number;
  projection: string;
  source_tiles: string[];
  coverage_fraction: number;
  license_url: string;
  cache_hit: boolean;
  grid: number[];
}

export interface SystemStatus {
  status: string;
  device_name: string;
  processor: string;
  logical_processors: number;
  parallel_engine: string;
  gpu_compute: string;
}

export interface HillshadeParams {
  azimuth: number;
  altitude: number;
  hazardThreshold: number;
}

export interface ViewshedParams {
  observerRow: number;
  observerCol: number;
  eyeHeight: number;
  maxRadius: number;
}

export interface FloodParams {
  delta: number;
  seedRow: number;
  seedCol: number;
}

export interface BenchmarkRecord {
  workload: string;
  size: string;
  implementation: 'serial' | 'openmp';
  threads: number;
  schedule: string;
  time_ms: number;
  speedup: number;
  verified: string;
  max_abs_diff: number;
  mismatches: number;
}

export interface BenchmarkResponse {
  benchmark_summary: BenchmarkRecord[];
}

export interface MpiBenchmarkRecord {
  workload: string;
  size: string;
  implementation: string;
  ranks: number;
  serial_ms: number;
  mpi_ms: number;
  speedup: number;
  verified: string;
  max_abs_diff: number;
  mismatches: number;
}

export interface MpiBenchmarkResponse {
  benchmark_summary: MpiBenchmarkRecord[];
}

export interface GpuBenchmarkRecord {
  timestamp_utc: string;
  gpu_name: string;
  compute_capability: number;
  gpu_memory: string;
  driver_version: string;
  cuda_compiler: string;
  openacc_compiler: string;
  grid: string;
  cell_size_m: number;
  implementation: 'serial' | 'CUDA' | 'OpenACC';
  variant: string;
  block_side: number | null;
  repetitions: number;
  serial_ms: number;
  kernel_ms: number;
  h2d_ms: number;
  d2h_ms: number;
  compute_transfer_ms: number;
  kernel_speedup: number;
  compute_transfer_speedup: number;
  max_abs_diff: number;
  mismatched_cells: number;
  tolerance: number;
  verified: string;
}

export interface GpuBenchmarkProvenance {
  dataset_id?: string;
  source?: string;
  latitude?: number;
  longitude?: number;
  rows?: number;
  cols?: number;
  cell_size_m?: number;
  coverage_fraction?: number;
  fetched_at_utc?: string;
  source_resolution?: string;
  projection?: string;
  source_tiles?: string[];
  license_url?: string;
}

export interface GpuBenchmarkResponse {
  benchmark_summary: GpuBenchmarkRecord[];
  provenance: GpuBenchmarkProvenance | null;
}

export type TerrainWorkload = 'hillshade' | 'viewshed' | 'flood';
export type CpuExecutionMode = 'serial' | 'openmp';

export interface NativeComparisonRequest {
  workload: TerrainWorkload;
  rows: number;
  cols: number;
  cell_size_m: number;
  elevations: number[];
  threads: number;
  azimuth?: number;
  altitude?: number;
  hazard_threshold?: number;
  observer_row?: number;
  observer_col?: number;
  eye_height?: number;
  max_radius?: number;
  water_rise?: number;
  seed_row?: number;
  seed_col?: number;
}

export interface NativeComparisonResponse {
  workload: TerrainWorkload;
  rows: number;
  cols: number;
  threads: number;
  repetitions: number;
  serial_time_ms: number;
  openmp_time_ms: number;
  speedup: number;
  verified: boolean;
  mismatches: number;
  max_abs_diff: number;
  serial_metrics: Record<string, number>;
  openmp_metrics: Record<string, number>;
  timing_scope: string;
}

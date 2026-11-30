import {
  SystemStatus,
  PresetLocation,
  ResolvedLocation,
  BenchmarkResponse,
  MpiBenchmarkResponse,
  NativeComparisonRequest,
  NativeComparisonResponse,
  GpuBenchmarkResponse,
} from '../types';

const API_BASE = '/api';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error(
        'Cannot reach the local terrain API. Keep the API server running at 127.0.0.1:8000 and refresh the app.'
      );
    }
    throw error;
  }
  if (!response.ok) {
    const body = await response.text();
    let message = body || response.statusText;
    try {
      const parsed: unknown = JSON.parse(body);
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'detail' in parsed &&
        typeof parsed.detail === 'string'
      ) {
        message = parsed.detail;
      }
    } catch {
      // Keep the response body as the error when it is not JSON.
    }
    throw new Error(message || `Request failed with status ${response.status}`);
  }
  return response.json() as Promise<T>;
}

export async function fetchSystemStatus(): Promise<SystemStatus> {
  return requestJson<SystemStatus>(`${API_BASE}/status`);
}

export async function fetchGlobePresets(): Promise<PresetLocation[]> {
  return requestJson<PresetLocation[]>(`${API_BASE}/presets`);
}

export async function resolveGlobeLocation(
  lat: number,
  lon: number,
  name?: string
): Promise<ResolvedLocation> {
  return requestJson<ResolvedLocation>(`${API_BASE}/location/resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lat, lon, name }),
  });
}

export async function fetchBenchmarks(): Promise<BenchmarkResponse> {
  return requestJson<BenchmarkResponse>(`${API_BASE}/benchmarks`);
}

export async function fetchMpiBenchmarks(): Promise<MpiBenchmarkResponse> {
  return requestJson<MpiBenchmarkResponse>(`${API_BASE}/mpi-benchmarks`);
}

export async function fetchGpuBenchmarks(): Promise<GpuBenchmarkResponse> {
  return requestJson<GpuBenchmarkResponse>(`${API_BASE}/gpu-benchmarks`);
}

export async function compareNativeTerrain(
  request: NativeComparisonRequest
): Promise<NativeComparisonResponse> {
  return requestJson<NativeComparisonResponse>(`${API_BASE}/terrain/compare`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}

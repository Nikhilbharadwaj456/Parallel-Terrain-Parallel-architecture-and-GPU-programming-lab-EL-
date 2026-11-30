import React from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Cpu,
  Database,
  Gauge,
  MapPinned,
  Zap,
} from 'lucide-react';
import {
  BenchmarkRecord,
  FloodParams,
  GpuBenchmarkProvenance,
  GpuBenchmarkRecord,
  HillshadeParams,
  MpiBenchmarkRecord,
  NativeComparisonResponse,
  ResolvedLocation,
  ViewshedParams,
} from '../types';
import {
  FloodMetrics,
  TerrainMetrics,
  ViewshedMetrics,
} from '../utils/terrainEngine';

interface TelemetryHUDProps {
  benchmarks: BenchmarkRecord[];
  mpiBenchmarks: MpiBenchmarkRecord[];
  gpuBenchmarks: GpuBenchmarkRecord[];
  gpuProvenance: GpuBenchmarkProvenance | null;
  activeTab: 'sun' | 'viewshed' | 'flood';
  hillshadeParams: HillshadeParams;
  viewshedParams: ViewshedParams;
  floodParams: FloodParams;
  liveMetrics: {
    terrain?: TerrainMetrics;
    viewshed?: ViewshedMetrics;
    flood?: FloodMetrics;
  };
  selectedLocation: ResolvedLocation | null;
  nativeComparison: NativeComparisonResponse | null;
  onBackToAnalysis: () => void;
}

interface TimingBarProps {
  label: string;
  timeMs: number;
  maxMs: number;
}

const TimingBar: React.FC<TimingBarProps> = ({ label, timeMs, maxMs }) => {
  const width = maxMs > 0 ? Math.max((timeMs / maxMs) * 100, 1) : 0;
  return (
    <div className="timing-bar-row">
      <span className="timing-bar-label">{label}</span>
      <div className="timing-bar-track" aria-hidden="true">
        <div className="timing-bar-fill" style={{ width: `${width}%` }} />
      </div>
      <strong>{timeMs.toFixed(4)} ms</strong>
    </div>
  );
};

const formatResult = (value: number | undefined, digits = 0): string =>
  value === undefined
    ? '—'
    : value.toLocaleString(undefined, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      });

const WORKLOADS = ['hillshade', 'viewshed', 'flood'];

export const TelemetryHUD: React.FC<TelemetryHUDProps> = ({
  benchmarks,
  mpiBenchmarks,
  gpuBenchmarks,
  gpuProvenance,
  activeTab,
  hillshadeParams,
  viewshedParams,
  floodParams,
  liveMetrics,
  selectedLocation,
  nativeComparison,
  onBackToAnalysis,
}) => {
  const verifiedCount = benchmarks.filter(
    (record) => record.implementation === 'openmp' && record.verified === 'PASS'
  ).length;
  const verifiedGpuCount = gpuBenchmarks.filter(
    (record) => record.implementation !== 'serial' && record.verified === 'PASS'
  ).length;
  const gpuReference = gpuBenchmarks.find((record) => record.implementation === 'serial');
  const gpuVariants = gpuBenchmarks.filter((record) => record.implementation !== 'serial');
  const gpuMetadata = gpuVariants[0] ?? gpuBenchmarks[0];
  const openmpRecords = benchmarks.filter((record) => record.implementation === 'openmp');
  const bestOpenMP = openmpRecords.reduce<BenchmarkRecord | null>(
    (best, record) => (!best || record.speedup > best.speedup ? record : best),
    null
  );
  const bestGpu = gpuVariants.reduce<GpuBenchmarkRecord | null>(
    (best, record) =>
      (!best || record.compute_transfer_speedup > best.compute_transfer_speedup ? record : best),
    null
  );
  const location = gpuProvenance?.latitude !== undefined
    && gpuProvenance.longitude !== undefined
    ? `${Math.abs(gpuProvenance.latitude).toFixed(2)}°${gpuProvenance.latitude >= 0 ? 'N' : 'S'}, ${Math.abs(gpuProvenance.longitude).toFixed(2)}°${gpuProvenance.longitude >= 0 ? 'E' : 'W'}`
    : null;
  const selectedWorkload = activeTab === 'sun' ? 'hillshade' : activeTab;
  const selectedAnalysisName = activeTab === 'sun'
    ? 'Hillshade'
    : activeTab === 'viewshed'
      ? 'Viewshed'
      : 'Seeded flood';
  const selectedMetric = activeTab === 'sun'
    ? liveMetrics.terrain
    : activeTab === 'viewshed'
      ? liveMetrics.viewshed
      : liveMetrics.flood;
  const selectedSerial = benchmarks.find(
    (record) => record.workload === selectedWorkload && record.implementation === 'serial'
  );
  const selectedOpenMP = benchmarks.find(
    (record) => record.workload === selectedWorkload && record.implementation === 'openmp'
  );
  const liveNativeComparison = nativeComparison?.workload === selectedWorkload
    ? nativeComparison
    : null;
  const selectedGpuVariants = activeTab === 'sun' ? gpuVariants : [];
  const serialTimeMs = liveNativeComparison?.serial_time_ms ?? selectedSerial?.time_ms;
  const openmpTimeMs = liveNativeComparison?.openmp_time_ms ?? selectedOpenMP?.time_ms;
  const cpuMaxMs = Math.max(serialTimeMs ?? 0, openmpTimeMs ?? 0);
  const gpuMaxMs = selectedGpuVariants.reduce(
    (maximum, record) => Math.max(maximum, record.compute_transfer_ms),
    0
  );
  const currentOutput = activeTab === 'sun'
    ? [
        { label: 'Mean slope', value: `${formatResult(liveMetrics.terrain?.meanSlope, 1)}°` },
        { label: 'Maximum slope', value: `${formatResult(liveMetrics.terrain?.maxSlope, 1)}°` },
        { label: 'Hazard cells', value: formatResult(liveMetrics.terrain?.hazardCells) },
        { label: 'Cells over threshold', value: `${formatResult(liveMetrics.terrain?.hazardPct, 1)}%` },
        { label: 'Browser calculation', value: `${formatResult(liveMetrics.terrain?.calcTimeMs, 2)} ms` },
      ]
    : activeTab === 'viewshed'
      ? [
          { label: 'Visible cells', value: formatResult(liveMetrics.viewshed?.visibleCells) },
          { label: 'Visible grid area', value: `${formatResult(liveMetrics.viewshed?.visiblePct, 1)}%` },
          { label: 'Browser calculation', value: `${formatResult(liveMetrics.viewshed?.calcTimeMs, 2)} ms` },
        ]
      : [
          { label: 'Below threshold', value: formatResult(liveMetrics.flood?.naiveCells) },
          { label: 'Seed-connected', value: formatResult(liveMetrics.flood?.connectedCells) },
          { label: 'Disconnected', value: formatResult(liveMetrics.flood?.filteredDepressions) },
          { label: 'Cells visited (max 250 shown)', value: formatResult(liveMetrics.flood?.iterations) },
          { label: 'Browser calculation', value: `${formatResult(liveMetrics.flood?.calcTimeMs, 2)} ms` },
        ];
  const selectedParameters = activeTab === 'sun'
    ? `Sun azimuth ${hillshadeParams.azimuth}°, altitude ${hillshadeParams.altitude}°; hazard threshold ${hillshadeParams.hazardThreshold}°`
    : activeTab === 'viewshed'
      ? `Observer cell (${viewshedParams.observerRow}, ${viewshedParams.observerCol}); eye height ${viewshedParams.eyeHeight} m; radius ${viewshedParams.maxRadius} cells`
      : `Water rise +${floodParams.delta} m; seed cell (${floodParams.seedRow}, ${floodParams.seedCol})`;
  const interpretation = activeTab === 'sun'
    ? 'Cells at or above the slope threshold are highlighted as hazards. Lowering the threshold can only keep or increase the flagged-cell count.'
    : activeTab === 'viewshed'
      ? 'Visibility is evaluated from the selected observer within the chosen radius. The visible-area percentage uses the full grid as its denominator.'
      : 'The threshold count includes every cell below the water level; the connected count includes only cells reachable from the selected seed.';
  const parallelPattern = activeTab === 'sun'
    ? 'Parallel pattern: Data-parallel 2D stencil — every cell computes the same 3×3 neighborhood independently, so it scales cleanly across threads.'
    : activeTab === 'viewshed'
      ? 'Parallel pattern: Irregular ray-marching — ray lengths vary per cell, causing uneven work across threads (load imbalance).'
      : 'Parallel pattern: Frontier propagation (BFS) — cells depend on neighbors in waves, so synchronization and memory access limit speedup.';
  const activeSpeedup = liveNativeComparison?.speedup ?? selectedOpenMP?.speedup;
  const activeThreads = liveNativeComparison?.threads ?? selectedOpenMP?.threads;
  const parallelEfficiencyPct = activeSpeedup && activeThreads
    ? (activeSpeedup / activeThreads) * 100
    : undefined;

  return (
    <div className="telemetry-dashboard-container">
      <div className="telemetry-header">
        <div className="telemetry-title-block">
          <div className="title-row">
            <Gauge className="icon-cyan" size={24} />
            <h2>Terrain Results &amp; Performance</h2>
          </div>
          <p className="subtitle">
            See how the selected terrain settings shape the output, then compare the matching
            measured CPU and cloud GPU results.
          </p>
        </div>
        <div className="telemetry-actions-row">
          <button className="telemetry-back-btn" onClick={onBackToAnalysis}>
            <ArrowLeft size={16} />
            <span>Back to terrain analysis</span>
          </button>
          {verifiedCount > 0 && (
            <div className="verification-pill">
              <CheckCircle2 size={18} className="icon-emerald" />
              <div>
                <div className="verify-title">{verifiedCount} OpenMP outputs verified</div>
                <div className="verify-sub">Against the serial C reference</div>
              </div>
            </div>
          )}
          {verifiedGpuCount > 0 && (
            <div className="verification-pill">
              <CheckCircle2 size={18} className="icon-emerald" />
              <div>
                <div className="verify-title">{verifiedGpuCount} cloud GPU variants verified</div>
                <div className="verify-sub">Against the cloud serial reference</div>
              </div>
            </div>
          )}
        </div>
      </div>

      <section className="project-overview-card">
        <div className="project-overview-copy">
          <span className="project-eyebrow">Real terrain · measured parallel benchmarks</span>
          <h3>One terrain workload. Multiple parallel execution paths.</h3>
          <p>
            Fetch a real elevation crop, analyze it interactively, then compare verified C/OpenMP
            results on this computer with CUDA and OpenACC results measured on a cloud GPU.
          </p>
          <div className="project-evidence-tags">
            <span><CheckCircle2 size={14} /> Real Copernicus GLO-30 data</span>
            <span><CheckCircle2 size={14} /> Output checked against serial references</span>
            <span><CheckCircle2 size={14} /> GPU measurements labeled as cloud</span>
          </div>
        </div>
        <div className="project-execution-flow" aria-label="Terrain workload execution flow">
          <div><Database size={16} /><span>Elevation data</span></div>
          <span className="project-flow-arrow">→</span>
          <div><MapPinned size={16} /><span>Terrain kernels</span></div>
          <span className="project-flow-branch">Measured on both paths</span>
          <div className="project-execution-targets">
            <div><Cpu size={16} /><span>CPU / OpenMP</span></div>
            <div><Zap size={16} /><span>Cloud CUDA / OpenACC</span></div>
          </div>
        </div>
      </section>

      <section className="selected-analysis-card">
        <div className="selected-analysis-header">
          <div>
            <span className="project-eyebrow">From your Terrain Analysis selection</span>
            <h3>Selected analysis: {selectedAnalysisName}</h3>
            <p>
              {selectedLocation
                ? `${selectedLocation.name} · ${selectedLocation.rows} x ${selectedLocation.cols} cells · ${selectedLocation.cell_size_m} m grid`
                : 'Load a terrain grid to see its current output and matching measurements.'}
            </p>
          </div>
          <span className="analysis-mode-badge">{selectedAnalysisName}</span>
        </div>

        <div className="selected-analysis-layout">
          <div className="selected-output-panel">
            <h4>Current interactive output</h4>
            <p className="selected-interpretation">{interpretation}</p>
            <div className="selected-output-grid">
              {currentOutput.map((item) => (
                <div className="selected-output-metric" key={item.label}>
                  <span>{item.label}</span>
                  <strong>{selectedMetric ? item.value : 'Waiting for terrain output'}</strong>
                </div>
              ))}
            </div>
            <p className="selected-parameters">
              <strong>Current settings:</strong> {selectedParameters}
            </p>
          </div>

          <div className="selected-benchmark-panel">
            <h4>Same workload: native C benchmark</h4>
            {liveNativeComparison ? (
              <>
                <div className="selected-benchmark-values">
                  <div><span>Serial C, selected grid</span><strong>{liveNativeComparison.serial_time_ms.toFixed(4)} ms</strong></div>
                  <div><span>OpenMP C, selected grid</span><strong>{liveNativeComparison.openmp_time_ms.toFixed(4)} ms</strong></div>
                  <div><span>Live grid</span><strong>{liveNativeComparison.rows} × {liveNativeComparison.cols}</strong></div>
                  <div><span>OpenMP speedup</span><strong>{liveNativeComparison.speedup.toFixed(2)}×</strong></div>
                  <div>
                    <span>Parallel efficiency</span>
                    <strong>{parallelEfficiencyPct !== undefined ? `${parallelEfficiencyPct.toFixed(0)}%` : '—'}</strong>
                  </div>
                  <div>
                    <span>Correctness</span>
                    <strong>{liveNativeComparison.verified ? 'PASS' : 'FAIL'}, {liveNativeComparison.mismatches} mismatches</strong>
                  </div>
                </div>
                <p className="selected-interpretation">
                  Both native versions ran on the selected grid and settings using {liveNativeComparison.threads} OpenMP threads.
                  {` ${liveNativeComparison.timing_scope}`}
                </p>
                <p className="parallel-pattern-note">{parallelPattern}</p>
              </>
            ) : selectedSerial && selectedOpenMP ? (
              <>
                <div className="selected-benchmark-values">
                  <div><span>Serial C</span><strong>{selectedSerial.time_ms.toFixed(3)} ms</strong></div>
                  <div><span>OpenMP C</span><strong>{selectedOpenMP.time_ms.toFixed(3)} ms</strong></div>
                  <div><span>Benchmark grid</span><strong>{selectedSerial.size}</strong></div>
                  <div><span>OpenMP speedup</span><strong>{selectedOpenMP.speedup.toFixed(2)}x</strong></div>
                  <div>
                    <span>Parallel efficiency</span>
                    <strong>{parallelEfficiencyPct !== undefined ? `${parallelEfficiencyPct.toFixed(0)}%` : '—'}</strong>
                  </div>
                  <div>
                    <span>Correctness</span>
                    <strong>{selectedOpenMP.verified}, {selectedOpenMP.mismatches} mismatches</strong>
                  </div>
                </div>
                <p className="selected-interpretation">
                  Same algorithm, but the recorded C benchmark uses its own {selectedSerial.size} input;
                  it is not rerun on the live browser grid. Browser calculation time is not used to
                  calculate the native speedup.
                </p>
                <p className="parallel-pattern-note">{parallelPattern}</p>
              </>
            ) : (
              <div className="benchmark-empty">No matching serial/OpenMP benchmark is available.</div>
            )}
          </div>
        </div>

        <div className="selected-timing-charts">
          <section className="selected-mini-chart">
            <div>
              <h4>{selectedAnalysisName}: local CPU timing</h4>
              <p>
                {liveNativeComparison
                  ? `Both native versions ran on the selected ${liveNativeComparison.rows} × ${liveNativeComparison.cols} grid; shorter bars mean less measured time.`
                  : `Recorded serial and OpenMP C on ${selectedSerial?.size ?? 'the benchmark grid'}; shorter bars mean less measured time.`}
              </p>
            </div>
            {serialTimeMs !== undefined && openmpTimeMs !== undefined ? (
              <div
                className="timing-bar-chart"
                role="img"
                aria-label={`${selectedAnalysisName} local CPU timings: serial ${serialTimeMs.toFixed(3)} milliseconds, OpenMP ${openmpTimeMs.toFixed(3)} milliseconds`}
              >
                <TimingBar label="Serial C" timeMs={serialTimeMs} maxMs={cpuMaxMs} />
                <TimingBar label="OpenMP C" timeMs={openmpTimeMs} maxMs={cpuMaxMs} />
              </div>
            ) : (
              <div className="benchmark-empty">No matching CPU timings to plot.</div>
            )}
          </section>

          <section className="selected-mini-chart">
            <div>
              <h4>{activeTab === 'sun' ? 'Hillshade: cloud GPU timing' : `${selectedAnalysisName}: cloud GPU timing`}</h4>
              <p>
                {activeTab === 'sun'
                  ? `Recorded ${gpuMetadata?.grid} cloud run on ${gpuMetadata?.gpu_name}; shorter bars mean less compute-plus-transfer time. It does not rerun the current browser grid.`
                  : 'Cloud GPU measurements are available for hillshade only, not this analysis mode.'}
              </p>
            </div>
            {activeTab === 'sun' && selectedGpuVariants.length > 0 ? (
              <div
                className="timing-bar-chart"
                role="img"
                aria-label="Hillshade cloud GPU compute-plus-transfer timings in milliseconds"
              >
                {selectedGpuVariants.map((record) => (
                  <TimingBar
                    key={`${record.implementation}-${record.variant}-${record.block_side ?? 'none'}`}
                    label={`${record.implementation} ${record.variant}${record.block_side ? ` ${record.block_side}x${record.block_side}` : ''}`}
                    timeMs={record.compute_transfer_ms}
                    maxMs={gpuMaxMs}
                  />
                ))}
              </div>
            ) : (
              <div className="benchmark-empty">
                {activeTab === 'sun'
                  ? 'No cloud GPU hillshade timings are installed.'
                  : 'No cloud GPU comparison is claimed for viewshed or flood.'}
              </div>
            )}
          </section>
        </div>
      </section>

      <section className="project-kpi-grid" aria-label="Benchmark summary">
        <div className="project-kpi-card">
          <span className="project-kpi-label">Local OpenMP checks</span>
          <strong>{openmpRecords.length ? `${verifiedCount}/${openmpRecords.length}` : '—'}</strong>
          <span>Hillshade, viewshed and flood versus serial C</span>
        </div>
        <div className="project-kpi-card">
          <span className="project-kpi-label">Cloud GPU checks</span>
          <strong>{gpuVariants.length ? `${verifiedGpuCount}/${gpuVariants.length}` : '—'}</strong>
          <span>CUDA and OpenACC variants versus cloud serial C</span>
        </div>
        <div className="project-kpi-card">
          <span className="project-kpi-label">Best local OpenMP speedup</span>
          <strong>{bestOpenMP ? `${bestOpenMP.speedup.toFixed(2)}x` : '—'}</strong>
          <span>
            {bestOpenMP
              ? `${bestOpenMP.workload}, measured on this computer`
              : 'Run local CPU benchmarks to populate'}
          </span>
        </div>
        <div className="project-kpi-card">
          <span className="project-kpi-label">Best cloud hillshade compute + transfer</span>
          <strong>{bestGpu ? `${bestGpu.compute_transfer_speedup.toFixed(2)}x` : '—'}</strong>
          <span>
            {bestGpu
              ? `${bestGpu.implementation} ${bestGpu.variant} vs cloud hillshade serial; not laptop GPU speed`
              : 'Cloud GPU benchmark data not installed'}
          </span>
        </div>
      </section>

      <div className="chart-card benchmark-results-card">
        <div className="chart-header">
          <Cpu size={16} className="icon-cyan" />
          <h3>Local CPU: hillshade, viewshed and seeded flood</h3>
        </div>
        {benchmarks.length === 0 ? (
          <div className="benchmark-empty">
            No local CPU benchmark CSV is available yet. Run the platform launcher from the
            Combined implementation folder to measure these workloads.
          </div>
        ) : (
          <>
            <div className="benchmark-table-wrapper">
              <table className="benchmark-table">
                <thead>
                  <tr>
                    <th>Workload</th>
                    <th>Grid</th>
                    <th>Serial (ms)</th>
                    <th>OpenMP (ms)</th>
                    <th>Threads / schedule</th>
                    <th>Speedup</th>
                    <th>Output check</th>
                  </tr>
                </thead>
                <tbody>
                  {WORKLOADS.map((workload) => {
                    const serial = benchmarks.find(
                      (record) =>
                        record.workload === workload && record.implementation === 'serial'
                    );
                    const openmp = benchmarks.find(
                      (record) =>
                        record.workload === workload && record.implementation === 'openmp'
                    );
                    if (!serial && !openmp) return null;
                    return (
                      <tr key={workload}>
                        <td>{workload}</td>
                        <td>{serial?.size ?? openmp?.size ?? 'Not available'}</td>
                        <td>{serial ? serial.time_ms.toFixed(3) : 'Not available'}</td>
                        <td>{openmp ? openmp.time_ms.toFixed(3) : 'Not available'}</td>
                        <td>
                          {openmp
                            ? `${openmp.threads} / ${openmp.schedule}`
                            : 'Not available'}
                        </td>
                        <td>{openmp ? `${openmp.speedup.toFixed(2)}x` : 'Not available'}</td>
                        <td>
                          {openmp
                            ? `${openmp.verified}, max diff ${openmp.max_abs_diff.toExponential(1)}`
                            : 'Not available'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="cpu-graphs-grid">
              <div className="cpu-speedup-chart">
                <div className="chart-sub-header">
                  <strong>Serial vs. OpenMP runtime (ms)</strong>
                  <div className="gpu-legend">
                    <span><i className="legend-dot h2d" />Serial C</span>
                    <span><i className="legend-dot kernel" />OpenMP C</span>
                  </div>
                </div>
                {(() => {
                  const rows = WORKLOADS.map((workload) => ({
                    workload,
                    serial: benchmarks.find((r) => r.workload === workload && r.implementation === 'serial'),
                    openmp: benchmarks.find((r) => r.workload === workload && r.implementation === 'openmp'),
                  })).filter((r) => r.serial && r.openmp);
                  const maxMs = Math.max(
                    1,
                    ...rows.flatMap((r) => [r.serial!.time_ms, r.openmp!.time_ms])
                  );
                  const chartW = 360;
                  const chartH = 175;
                  const padL = 42;
                  const padB = 26;
                  const padT = 18;
                  const plotW = chartW - padL - 12;
                  const plotH = chartH - padT - padB;
                  const groupW = plotW / Math.max(rows.length, 1);
                  return (
                    <svg className="svg-graph" viewBox={`0 0 ${chartW} ${chartH}`} role="img" aria-label="Serial vs OpenMP runtime bar graph">
                      {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                        const y = padT + plotH * (1 - t);
                        return (
                          <g key={t}>
                            <line x1={padL} y1={y} x2={chartW - 12} y2={y} stroke="rgba(148,163,184,0.16)" strokeWidth="1" />
                            <text x={padL - 6} y={y + 3} textAnchor="end" className="svg-axis-label">
                              {Math.round(maxMs * t)}
                            </text>
                          </g>
                        );
                      })}
                      {rows.map((row, idx) => {
                        const cx = padL + groupW * (idx + 0.5);
                        const barW = 22;
                        const sH = Math.max((row.serial!.time_ms / maxMs) * plotH, 2);
                        const oH = Math.max((row.openmp!.time_ms / maxMs) * plotH, 2);
                        return (
                          <g key={row.workload}>
                            <rect x={cx - barW - 2} y={padT + plotH - sH} width={barW} height={sH} rx="3" fill="#f59e0b" />
                            <rect x={cx + 2} y={padT + plotH - oH} width={barW} height={oH} rx="3" fill="#22c55e" />
                            <text x={cx - barW / 2 - 2} y={padT + plotH - sH - 4} textAnchor="middle" className="svg-val-label">
                              {row.serial!.time_ms.toFixed(0)}
                            </text>
                            <text x={cx + barW / 2 + 2} y={padT + plotH - oH - 4} textAnchor="middle" className="svg-val-label">
                              {row.openmp!.time_ms.toFixed(0)}
                            </text>
                            <text x={cx} y={chartH - 7} textAnchor="middle" className="svg-cat-label">
                              {row.workload}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  );
                })()}
              </div>

              <div className="cpu-speedup-chart">
                <div className="chart-sub-header">
                  <strong>OpenMP speedup &amp; efficiency</strong>
                  <span>Serial baseline = 1.00×</span>
                </div>
                {(() => {
                  const rows = WORKLOADS.map((workload) =>
                    benchmarks.find((r) => r.workload === workload && r.implementation === 'openmp')
                  ).filter((r): r is BenchmarkRecord => Boolean(r));
                  const maxSp = Math.max(1, ...rows.map((r) => r.speedup));
                  const chartW = 360;
                  const chartH = 175;
                  const padL = 36;
                  const padB = 26;
                  const padT = 18;
                  const plotW = chartW - padL - 12;
                  const plotH = chartH - padT - padB;
                  const groupW = plotW / Math.max(rows.length, 1);
                  const baselineY = padT + plotH * (1 - 1 / maxSp);
                  return (
                    <svg className="svg-graph" viewBox={`0 0 ${chartW} ${chartH}`} role="img" aria-label="OpenMP speedup bar graph">
                      {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                        const y = padT + plotH * (1 - t);
                        return (
                          <g key={t}>
                            <line x1={padL} y1={y} x2={chartW - 12} y2={y} stroke="rgba(148,163,184,0.16)" strokeWidth="1" />
                            <text x={padL - 6} y={y + 3} textAnchor="end" className="svg-axis-label">
                              {(maxSp * t).toFixed(1)}×
                            </text>
                          </g>
                        );
                      })}
                      <line x1={padL} y1={baselineY} x2={chartW - 12} y2={baselineY} stroke="rgba(251,191,36,0.55)" strokeDasharray="4 3" strokeWidth="1" />
                      {rows.map((row, idx) => {
                        const cx = padL + groupW * (idx + 0.5);
                        const barW = 34;
                        const h = Math.max((row.speedup / maxSp) * plotH, 2);
                        const eff = (row.speedup / row.threads) * 100;
                        return (
                          <g key={row.workload}>
                            <rect x={cx - barW / 2} y={padT + plotH - h} width={barW} height={h} rx="4" fill="#38bdf8" />
                            <text x={cx} y={padT + plotH - h - 4} textAnchor="middle" className="svg-val-label">
                              {row.speedup.toFixed(2)}× ({eff.toFixed(0)}%)
                            </text>
                            <text x={cx} y={chartH - 7} textAnchor="middle" className="svg-cat-label">
                              {row.workload}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  );
                })()}
              </div>
            </div>
            <p className="benchmark-note">
              These timings come from the computer running the local CPU benchmark. The CSV
              records the OpenMP schedule and cell-by-cell output check against serial C.
            </p>
          </>
        )}
      </div>

      <div className="chart-card benchmark-results-card">
        <div className="chart-header">
          <Cpu size={16} className="icon-cyan" />
          <h3>Distributed CPU (optional): MPI hillshade</h3>
        </div>
        {mpiBenchmarks.length === 0 ? (
          <div className="benchmark-empty">
            Optional MPI benchmark results are not installed on this machine. If an MPI toolchain
            (<code>mpicc</code> and <code>mpiexec</code>) is available, run{' '}
            <code>python terrain-analysis/python/benchmark_mpi.py</code> to measure and verify
            distributed row-strip MPI hillshade. The rest of the app runs without MPI.
          </div>
        ) : (
          <>
            <div className="benchmark-table-wrapper">
              <table className="benchmark-table">
                <thead>
                  <tr>
                    <th>Workload</th>
                    <th>Grid</th>
                    <th>Ranks</th>
                    <th>Serial (ms)</th>
                    <th>MPI (ms)</th>
                    <th>Speedup</th>
                    <th>Output check</th>
                  </tr>
                </thead>
                <tbody>
                  {mpiBenchmarks.map((record) => (
                    <tr key={`${record.workload}-${record.size}-${record.ranks}`}>
                      <td>{record.workload}</td>
                      <td>{record.size}</td>
                      <td>{record.ranks}</td>
                      <td>{record.serial_ms.toFixed(3)}</td>
                      <td>{record.mpi_ms.toFixed(3)}</td>
                      <td>{record.speedup.toFixed(2)}x</td>
                      <td>
                        {record.verified}, max diff {record.max_abs_diff.toExponential(1)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="benchmark-note">
              MPI decomposes the DEM into row strips across ranks with 1-row halo exchange
              (<code>MPI_Scatterv</code>, <code>MPI_Sendrecv</code>, <code>MPI_Gatherv</code>) and
              verifies every output cell against serial C.
            </p>
          </>
        )}
      </div>

      <div className="chart-card benchmark-results-card">
        <div className="chart-header">
          <Zap size={16} className="icon-cyan" />
          <h3>Cloud GPU: CUDA and OpenACC hillshade</h3>
        </div>
        {gpuVariants.length === 0 ? (
          <div className="benchmark-empty">
            No cloud GPU results are installed. Add the Kaggle or Colab results archive to
            <code> terrain-analysis/results/benchmarks </code> and refresh the app.
          </div>
        ) : (
          <>
            <p className="benchmark-note">
              {gpuMetadata?.gpu_name} (compute capability {gpuMetadata?.compute_capability}) ·{' '}
              {gpuMetadata?.grid} grid · cloud serial reference{' '}
              {gpuReference?.serial_ms.toFixed(3) ?? '—'} ms
              {location ? ` · Copernicus crop ${location}` : ''}
              {gpuProvenance?.source ? ` · ${gpuProvenance.source}` : ''}
            </p>
            <div className="benchmark-table-wrapper">
              <table className="benchmark-table gpu-benchmark-table">
                <thead>
                  <tr>
                    <th>Implementation</th>
                    <th>Variant / block</th>
                    <th>Kernel (ms)</th>
                    <th>H2D (ms)</th>
                    <th>D2H (ms)</th>
                    <th>Compute + transfer (ms)</th>
                    <th>Speedup</th>
                    <th>Output check</th>
                  </tr>
                </thead>
                <tbody>
                  {gpuVariants.map((record) => (
                    <tr key={`${record.implementation}-${record.variant}-${record.block_side ?? 'none'}`}>
                      <td>{record.implementation}</td>
                      <td>
                        {record.variant}
                        {record.block_side ? ` / ${record.block_side} x ${record.block_side}` : ''}
                      </td>
                      <td>{record.kernel_ms.toFixed(4)}</td>
                      <td>{record.h2d_ms.toFixed(4)}</td>
                      <td>{record.d2h_ms.toFixed(4)}</td>
                      <td>{record.compute_transfer_ms.toFixed(4)}</td>
                      <td>{record.compute_transfer_speedup.toFixed(2)}x</td>
                      <td>
                        {record.verified}, {record.mismatched_cells} mismatches
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="benchmark-note">
              Cloud run: {gpuMetadata?.timestamp_utc} · {gpuMetadata?.repetitions} repetitions ·
              GPU memory {gpuMetadata?.gpu_memory} · driver {gpuMetadata?.driver_version} · CUDA {gpuMetadata?.cuda_compiler} · OpenACC {gpuMetadata?.openacc_compiler}.
              Compute-plus-transfer excludes startup and allocation; OpenACC transfer timings
              use the corrected measurement boundaries. These are not laptop GPU measurements.
            </p>
            <div className="gpu-architecture-breakdown">
              <div className="gpu-breakdown-header">
                <strong>GPU speedup graph: kernel-only vs. compute + transfer</strong>
                <div className="gpu-legend">
                  <span><i className="legend-dot kernel" />Kernel-only speedup</span>
                  <span><i className="legend-dot d2h" />Compute + transfer speedup</span>
                </div>
              </div>
              {(() => {
                const maxSp = Math.max(
                  1,
                  ...gpuVariants.map((r) => Math.max(r.kernel_speedup, r.compute_transfer_speedup))
                );
                const chartW = 680;
                const chartH = 200;
                const padL = 44;
                const padB = 34;
                const padT = 20;
                const plotW = chartW - padL - 16;
                const plotH = chartH - padT - padB;
                const groupW = plotW / Math.max(gpuVariants.length, 1);
                return (
                  <svg className="svg-graph" viewBox={`0 0 ${chartW} ${chartH}`} role="img" aria-label="GPU speedup comparison graph">
                    {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                      const y = padT + plotH * (1 - t);
                      return (
                        <g key={t}>
                          <line x1={padL} y1={y} x2={chartW - 16} y2={y} stroke="rgba(148,163,184,0.16)" strokeWidth="1" />
                          <text x={padL - 6} y={y + 3} textAnchor="end" className="svg-axis-label">
                            {(maxSp * t).toFixed(0)}×
                          </text>
                        </g>
                      );
                    })}
                    {gpuVariants.map((record, idx) => {
                      const cx = padL + groupW * (idx + 0.5);
                      const barW = Math.min(20, groupW * 0.34);
                      const kH = Math.max((record.kernel_speedup / maxSp) * plotH, 2);
                      const tH = Math.max((record.compute_transfer_speedup / maxSp) * plotH, 2);
                      const shortLabel = record.block_side
                        ? `${record.variant} ${record.block_side}×${record.block_side}`
                        : `${record.implementation}`;
                      return (
                        <g key={`svg-sp-${record.implementation}-${record.variant}-${record.block_side ?? 'none'}`}>
                          <rect x={cx - barW - 2} y={padT + plotH - kH} width={barW} height={kH} rx="3" fill="#22c55e" />
                          <rect x={cx + 2} y={padT + plotH - tH} width={barW} height={tH} rx="3" fill="#38bdf8" />
                          <text x={cx - barW / 2 - 2} y={padT + plotH - kH - 4} textAnchor="middle" className="svg-val-label">
                            {record.kernel_speedup.toFixed(0)}×
                          </text>
                          <text x={cx + barW / 2 + 2} y={padT + plotH - tH - 4} textAnchor="middle" className="svg-val-label">
                            {record.compute_transfer_speedup.toFixed(1)}×
                          </text>
                          <text x={cx} y={chartH - 10} textAnchor="middle" className="svg-cat-label">
                            {shortLabel}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                );
              })()}
            </div>
            <div className="gpu-architecture-breakdown">
              <div className="gpu-breakdown-header">
                <strong>Where GPU time goes (ms): PCIe transfer vs. kernel compute</strong>
                <div className="gpu-legend">
                  <span><i className="legend-dot h2d" />H2D copy</span>
                  <span><i className="legend-dot kernel" />GPU kernel</span>
                  <span><i className="legend-dot d2h" />D2H copy</span>
                </div>
              </div>
              {(() => {
                const maxMs = Math.max(0.01, ...gpuVariants.map((r) => r.compute_transfer_ms));
                const chartW = 680;
                const chartH = 200;
                const padL = 44;
                const padB = 34;
                const padT = 20;
                const plotW = chartW - padL - 16;
                const plotH = chartH - padT - padB;
                const groupW = plotW / Math.max(gpuVariants.length, 1);
                return (
                  <svg className="svg-graph" viewBox={`0 0 ${chartW} ${chartH}`} role="img" aria-label="GPU H2D Kernel D2H stacked time graph">
                    {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                      const y = padT + plotH * (1 - t);
                      return (
                        <g key={t}>
                          <line x1={padL} y1={y} x2={chartW - 16} y2={y} stroke="rgba(148,163,184,0.16)" strokeWidth="1" />
                          <text x={padL - 6} y={y + 3} textAnchor="end" className="svg-axis-label">
                            {(maxMs * t).toFixed(2)}
                          </text>
                        </g>
                      );
                    })}
                    {gpuVariants.map((record, idx) => {
                      const cx = padL + groupW * (idx + 0.5);
                      const barW = Math.min(34, groupW * 0.55);
                      const h2dH = (record.h2d_ms / maxMs) * plotH;
                      const kH = (record.kernel_ms / maxMs) * plotH;
                      const d2hH = (record.d2h_ms / maxMs) * plotH;
                      const yD2h = padT + plotH - d2hH;
                      const yK = yD2h - kH;
                      const yH2d = yK - h2dH;
                      const shortLabel = record.block_side
                        ? `${record.variant} ${record.block_side}×${record.block_side}`
                        : `${record.implementation}`;
                      return (
                        <g key={`svg-stack-${record.implementation}-${record.variant}-${record.block_side ?? 'none'}`}>
                          <rect x={cx - barW / 2} y={yH2d} width={barW} height={Math.max(h2dH, 1)} fill="#f59e0b" />
                          <rect x={cx - barW / 2} y={yK} width={barW} height={Math.max(kH, 1)} fill="#22c55e" />
                          <rect x={cx - barW / 2} y={yD2h} width={barW} height={Math.max(d2hH, 1)} fill="#38bdf8" />
                          <text x={cx} y={yH2d - 4} textAnchor="middle" className="svg-val-label">
                            {record.compute_transfer_ms.toFixed(2)} ms
                          </text>
                          <text x={cx} y={chartH - 10} textAnchor="middle" className="svg-cat-label">
                            {shortLabel}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                );
              })()}
              <p className="parallel-pattern-note">
                <strong>GPU architecture concepts shown:</strong> For a {gpuMetadata?.grid} grid, PCIe data transfer (H2D + D2H) takes longer than the kernel math itself.
                The CUDA <code>shared</code> variant caches a tile with a 1-cell halo in fast on-chip shared memory to reduce global DRAM reads, while 8×8, 16×16, and 32×32 blocks test warp occupancy.
              </p>
            </div>
            {gpuProvenance && (
              <div className="cloud-provenance">
                <strong>Dataset provenance</strong>
                <span>
                  {gpuProvenance.source ?? 'DEM source'} ·{' '}
                  {gpuProvenance.source_resolution ?? 'source resolution not recorded'} ·{' '}
                  {gpuProvenance.projection ?? 'projection not recorded'} ·{' '}
                  {gpuProvenance.coverage_fraction !== undefined
                    ? `${(gpuProvenance.coverage_fraction * 100).toFixed(0)}% crop coverage`
                    : 'coverage not recorded'}
                </span>
                {gpuProvenance.source_tiles && (
                  <span>Source tile: {gpuProvenance.source_tiles.join(', ')}</span>
                )}
                {gpuProvenance.license_url && (
                  <a href={gpuProvenance.license_url} target="_blank" rel="noreferrer">
                    View Copernicus product terms
                  </a>
                )}
              </div>
            )}
          </>
        )}
      </div>

      <div className="project-integrity-note">
        <strong>How to read these results:</strong> Interactive output and calculation times come from
        single-threaded browser JavaScript. CPU bars are separate native C benchmarks; GPU bars are
        cloud Tesla T4 results. Compare timings only within their labeled execution path. Cloud GPU
        measurements currently cover hillshade only.
      </div>
    </div>
  );
};

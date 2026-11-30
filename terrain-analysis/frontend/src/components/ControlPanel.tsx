import React from 'react';
import { ArrowRight, Crosshair, Cpu, Radio, Sun, Waves } from 'lucide-react';
import {
  CpuExecutionMode,
  FloodParams,
  HillshadeParams,
  NativeComparisonResponse,
  ResolvedLocation,
  ViewshedParams,
} from '../types';
import {
  FloodMetrics,
  TerrainMetrics,
  ViewshedMetrics,
} from '../utils/terrainEngine';

interface ControlPanelProps {
  activeTab: 'sun' | 'viewshed' | 'flood';
  onSelectTab: (tab: 'sun' | 'viewshed' | 'flood') => void;
  location: ResolvedLocation | null;
  hillshadeParams: HillshadeParams;
  onChangeHillshade: (params: HillshadeParams) => void;
  viewshedParams: ViewshedParams;
  onChangeViewshed: (params: ViewshedParams) => void;
  floodParams: FloodParams;
  onChangeFlood: (params: FloodParams) => void;
  metrics: {
    terrain?: TerrainMetrics;
    viewshed?: ViewshedMetrics;
    flood?: FloodMetrics;
  };
  executionMode: CpuExecutionMode;
  onSelectExecutionMode: (mode: CpuExecutionMode) => void;
  nativeThreads: number;
  maxNativeThreads: number;
  onChangeNativeThreads: (threads: number) => void;
  nativeComparison: NativeComparisonResponse | null;
  nativeComparisonLoading: boolean;
  nativeComparisonError: string | null;
  onRunNativeComparison: () => void;
  onProceedToTelemetry: () => void;
}

const formatNumber = (value: number | undefined, digits = 1): string =>
  value === undefined ? '--' : value.toFixed(digits);

export const ControlPanel: React.FC<ControlPanelProps> = ({
  activeTab,
  onSelectTab,
  location,
  hillshadeParams,
  onChangeHillshade,
  viewshedParams,
  onChangeViewshed,
  floodParams,
  onChangeFlood,
  metrics,
  executionMode,
  onSelectExecutionMode,
  nativeThreads,
  maxNativeThreads,
  onChangeNativeThreads,
  nativeComparison,
  nativeComparisonLoading,
  nativeComparisonError,
  onRunNativeComparison,
  onProceedToTelemetry,
}) => (
  <div className="control-panel-container">
    <div className="control-tabs-nav">
      <button className={`tab-btn ${activeTab === 'sun' ? 'active' : ''}`} onClick={() => onSelectTab('sun')}>
        <Sun size={16} />
        <span>Hillshade</span>
      </button>
      <button
        className={`tab-btn ${activeTab === 'viewshed' ? 'active' : ''}`}
        onClick={() => onSelectTab('viewshed')}
      >
        <Radio size={16} />
        <span>Viewshed</span>
      </button>
      <button className={`tab-btn ${activeTab === 'flood' ? 'active' : ''}`} onClick={() => onSelectTab('flood')}>
        <Waves size={16} />
        <span>Flood</span>
      </button>
    </div>

    <div className="tab-content-area">
      {activeTab === 'sun' && (
        <section className="tab-pane">
          <div className="module-intro">
            <div className="module-title-row">
              <Sun className="icon-amber" size={18} />
              <h4>Hillshade and slope threshold</h4>
            </div>
            <p className="module-desc">
              A Horn 3x3 finite-difference stencil estimates slope and aspect from the selected elevation grid.
              Red cells meet the chosen slope threshold.
            </p>
          </div>
          <label className="slider-control">
            <span className="slider-label-row">
              <span className="slider-name">Sun azimuth</span>
              <span className="slider-val">{hillshadeParams.azimuth} deg</span>
            </span>
            <input
              className="range-slider"
              type="range"
              min="0"
              max="360"
              step="1"
              value={hillshadeParams.azimuth}
              onChange={(event) =>
                onChangeHillshade({ ...hillshadeParams, azimuth: Number(event.target.value) })
              }
            />
          </label>
          <label className="slider-control">
            <span className="slider-label-row">
              <span className="slider-name">Sun altitude</span>
              <span className="slider-val">{hillshadeParams.altitude} deg</span>
            </span>
            <input
              className="range-slider"
              type="range"
              min="10"
              max="90"
              step="1"
              value={hillshadeParams.altitude}
              onChange={(event) =>
                onChangeHillshade({ ...hillshadeParams, altitude: Number(event.target.value) })
              }
            />
          </label>
          <label className="slider-control">
            <span className="slider-label-row">
              <span className="slider-name">Slope threshold</span>
              <span className="slider-val">{hillshadeParams.hazardThreshold} deg</span>
            </span>
            <input
              className="range-slider slider-red"
              type="range"
              min="5"
              max="60"
              step="1"
              value={hillshadeParams.hazardThreshold}
              onChange={(event) =>
                onChangeHillshade({
                  ...hillshadeParams,
                  hazardThreshold: Number(event.target.value),
                })
              }
            />
          </label>
          <div className="kpi-grid">
            <div className="kpi-card">
              <span className="kpi-label">Maximum slope</span>
              <span className="kpi-value">{formatNumber(metrics.terrain?.maxSlope)} deg</span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">Mean slope</span>
              <span className="kpi-value">{formatNumber(metrics.terrain?.meanSlope)} deg</span>
            </div>
            <div className="kpi-card hazard-card">
              <span className="kpi-label">Cells over threshold</span>
              <span className="kpi-value">{formatNumber(metrics.terrain?.hazardPct)}%</span>
              <span className="kpi-sub">{metrics.terrain?.hazardCells ?? '--'} cells</span>
            </div>
          </div>
        </section>
      )}

      {activeTab === 'viewshed' && (
        <section className="tab-pane">
          <div className="module-intro">
            <div className="module-title-row">
              <Radio className="icon-emerald" size={18} />
              <h4>Line-of-sight viewshed</h4>
            </div>
            <p className="module-desc">
              Trace terrain obstruction from a selected observer cell. Click the raster to move the observer.
            </p>
          </div>
          <button
            className="secondary-btn"
            disabled={!location}
            onClick={() =>
              location &&
              onChangeViewshed({
                ...viewshedParams,
                observerRow: location.highest_cell[0],
                observerCol: location.highest_cell[1],
              })
            }
          >
            <Crosshair size={14} />
            <span>Place observer at highest grid cell</span>
          </button>
          <label className="slider-control">
            <span className="slider-label-row">
              <span className="slider-name">Observer height</span>
              <span className="slider-val">{viewshedParams.eyeHeight} m</span>
            </span>
            <input
              className="range-slider"
              type="range"
              min="1"
              max="100"
              step="1"
              value={viewshedParams.eyeHeight}
              onChange={(event) =>
                onChangeViewshed({ ...viewshedParams, eyeHeight: Number(event.target.value) })
              }
            />
          </label>
          <label className="slider-control">
            <span className="slider-label-row">
              <span className="slider-name">Maximum radius</span>
              <span className="slider-val">{viewshedParams.maxRadius} cells</span>
            </span>
            <input
              className="range-slider"
              type="range"
              min="1"
              max={Math.max(1, Math.min(location?.rows ?? 128, location?.cols ?? 128))}
              step="1"
              value={viewshedParams.maxRadius}
              onChange={(event) =>
                onChangeViewshed({ ...viewshedParams, maxRadius: Number(event.target.value) })
              }
            />
          </label>
          <div className="kpi-grid">
            <div className="kpi-card">
              <span className="kpi-label">Visible cells</span>
              <span className="kpi-value">{metrics.viewshed?.visibleCells ?? '--'}</span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">Visible area</span>
              <span className="kpi-value">{formatNumber(metrics.viewshed?.visiblePct)}%</span>
            </div>
          </div>
        </section>
      )}

      {activeTab === 'flood' && (
        <section className="tab-pane">
          <div className="module-intro">
            <div className="module-title-row">
              <Waves className="icon-cyan" size={18} />
              <h4>Seeded flood connectivity</h4>
            </div>
            <p className="module-desc">
              Compare an elevation threshold with eight-neighbour propagation from a seed cell.
              Click the raster to move the seed; the default is the lowest cell in this grid.
            </p>
          </div>
          <button
            className="secondary-btn"
            disabled={!location}
            onClick={() =>
              location &&
              onChangeFlood({
                ...floodParams,
                seedRow: location.lowest_cell[0],
                seedCol: location.lowest_cell[1],
              })
            }
          >
            <Waves size={14} />
            <span>Place seed at lowest grid cell</span>
          </button>
          <label className="slider-control">
            <span className="slider-label-row">
              <span className="slider-name">Water rise above minimum</span>
              <span className="slider-val">+{floodParams.delta} m</span>
            </span>
            <input
              className="range-slider"
              type="range"
              min="1"
              max="50"
              step="1"
              value={floodParams.delta}
              onChange={(event) =>
                onChangeFlood({ ...floodParams, delta: Number(event.target.value) })
              }
            />
          </label>
          <div className="kpi-grid">
            <div className="kpi-card">
              <span className="kpi-label">Threshold cells</span>
              <span className="kpi-value">{metrics.flood?.naiveCells ?? '--'}</span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">Connected cells</span>
              <span className="kpi-value">{metrics.flood?.connectedCells ?? '--'}</span>
            </div>
            <div className="kpi-card hazard-card">
              <span className="kpi-label">Disconnected cells</span>
              <span className="kpi-value">{metrics.flood?.filteredDepressions ?? '--'}</span>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">Cells visited (max 250 shown)</span>
              <span className="kpi-value">{metrics.flood?.iterations ?? '--'}</span>
            </div>
          </div>
        </section>
      )}

      <section className="native-execution-panel" aria-label="Serial and OpenMP comparison">
        <div className="module-intro">
          <div className="module-title-row">
            <Cpu className="icon-cyan" size={18} />
            <h4>Compare CPU execution modes</h4>
          </div>
          <p className="module-desc">
            Run the selected terrain grid and settings through both native C implementations.
            Outputs are checked before comparing their measured compute times.
          </p>
        </div>
        <div className="execution-mode-tabs" role="tablist" aria-label="Native comparison result view">
          <button
            type="button"
            role="tab"
            aria-selected={executionMode === 'serial'}
            className={`execution-mode-btn ${executionMode === 'serial' ? 'active' : ''}`}
            onClick={() => onSelectExecutionMode('serial')}
          >
            Serial mode
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={executionMode === 'openmp'}
            className={`execution-mode-btn ${executionMode === 'openmp' ? 'active' : ''}`}
            onClick={() => onSelectExecutionMode('openmp')}
          >
            Parallel mode (OpenMP)
          </button>
        </div>
        <label className="slider-control native-thread-control">
          <span className="slider-label-row">
            <span className="slider-name">OpenMP threads</span>
            <span className="slider-val">{nativeThreads}</span>
          </span>
          <input
            className="range-slider"
            type="range"
            min="1"
            max={maxNativeThreads}
            step="1"
            value={Math.min(nativeThreads, maxNativeThreads)}
            onChange={(event) => onChangeNativeThreads(Number(event.target.value))}
          />
        </label>
        <button
          type="button"
          className="secondary-btn native-run-btn"
          disabled={!location || nativeComparisonLoading}
          onClick={onRunNativeComparison}
        >
          <span>{nativeComparisonLoading ? 'Running both CPU versions…' : 'Run serial + parallel comparison'}</span>
        </button>
        {nativeComparisonLoading && (
          <p className="native-comparison-status" role="status">
            Compiling if needed, then running and verifying both implementations…
          </p>
        )}
        {!nativeComparison && !nativeComparisonLoading && !nativeComparisonError && (
          <p className="native-comparison-status">
            Run the comparison after choosing a terrain mode or changing its settings.
          </p>
        )}
        {nativeComparisonError && (
          <p className="native-comparison-error" role="alert">{nativeComparisonError}</p>
        )}
        {nativeComparison && (
          <div className="native-comparison-result">
            <div className="native-result-heading">
              <strong>{executionMode === 'serial' ? 'Serial C result' : 'Parallel OpenMP result'}</strong>
              <span>
                {nativeComparison.rows} × {nativeComparison.cols} ·{' '}
                {executionMode === 'serial'
                  ? '1 thread (serial)'
                  : `${nativeComparison.threads} OpenMP threads`}
              </span>
            </div>
            <div className="native-result-metrics">
              {Object.entries(
                executionMode === 'serial'
                  ? nativeComparison.serial_metrics
                  : nativeComparison.openmp_metrics
              ).map(([name, value]) => (
                <div key={name}>
                  <span>{name.replace(/_/g, ' ')}</span>
                  <strong>
                    {name.endsWith('_pct')
                      ? `${value.toFixed(1)}%`
                      : name.includes('slope')
                        ? `${value.toFixed(1)}°`
                        : value.toLocaleString()}
                  </strong>
                </div>
              ))}
            </div>
            <div className="native-time-comparison">
              <div>
                <span>Serial C</span>
                <strong>{nativeComparison.serial_time_ms.toFixed(4)} ms</strong>
                <div className="native-time-track">
                  <span
                    style={{
                      width: `${(nativeComparison.serial_time_ms / Math.max(nativeComparison.serial_time_ms, nativeComparison.openmp_time_ms)) * 100}%`,
                    }}
                  />
                </div>
              </div>
              <div>
                <span>OpenMP C</span>
                <strong>{nativeComparison.openmp_time_ms.toFixed(4)} ms</strong>
                <div className="native-time-track">
                  <span
                    style={{
                      width: `${(nativeComparison.openmp_time_ms / Math.max(nativeComparison.serial_time_ms, nativeComparison.openmp_time_ms)) * 100}%`,
                    }}
                  />
                </div>
              </div>
            </div>
            <p className={`native-correctness ${nativeComparison.verified ? 'passed' : 'failed'}`}>
              Output check: {nativeComparison.verified ? 'PASS' : 'FAIL'} · {nativeComparison.mismatches} mismatches · max difference {nativeComparison.max_abs_diff.toExponential(2)}
            </p>
            <p className="native-speedup-note">
              {nativeComparison.speedup >= 1
                ? `OpenMP was ${nativeComparison.speedup.toFixed(2)}× as fast as serial for this run.`
                : `OpenMP was ${(1 / nativeComparison.speedup).toFixed(2)}× slower for this run; small workloads can lose time to parallel overhead.`}
              {' '}{nativeComparison.timing_scope}
            </p>
          </div>
        )}
        <p className="native-preview-note">
          The terrain map remains the responsive browser preview. These timings and correctness
          checks come from native C/OpenMP runs on the same selected grid and settings.
        </p>
      </section>

      <div className="analysis-method-note">
        Interactive raster values are computed in single-threaded JavaScript for responsive visualization.
        The comparison above reruns the selected grid using native serial C and OpenMP C.
      </div>
      <div className="control-bottom-bar">
        <button className="primary-action-btn" onClick={onProceedToTelemetry}>
          <span>View analysis results</span>
          <ArrowRight size={18} />
        </button>
      </div>
    </div>
  </div>
);

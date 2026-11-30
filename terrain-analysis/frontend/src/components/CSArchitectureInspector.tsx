import React from 'react';
import { Code, Database, Layers, ShieldCheck, X } from 'lucide-react';
import { ResolvedLocation } from '../types';

interface CSArchitectureInspectorProps {
  isOpen: boolean;
  onClose: () => void;
  location: ResolvedLocation | null;
  activeTab: 'sun' | 'viewshed' | 'flood';
}

export const CSArchitectureInspector: React.FC<CSArchitectureInspectorProps> = ({
  isOpen,
  onClose,
  location,
  activeTab,
}) => {
  if (!isOpen) return null;

  const cells = (location?.rows ?? 0) * (location?.cols ?? 0);
  const memoryBytes = cells * Float32Array.BYTES_PER_ELEMENT;

  return (
    <div className="inspector-modal-backdrop" onClick={onClose}>
      <div className="inspector-modal-content" onClick={(event) => event.stopPropagation()}>
        <div className="inspector-header">
          <div className="inspector-title-row">
            <Database className="icon-cyan" size={24} />
            <div>
              <h3>Data provenance and parallel-computing concepts</h3>
              <p className="inspector-subtitle">
                Values describe the selected grid and implemented local workloads.
              </p>
            </div>
          </div>
          <button className="inspector-close-btn" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </div>

        <div className="inspector-body">
          <section className="inspector-card">
            <div className="card-header">
              <Database size={16} className="icon-emerald" />
              <h4>Elevation source</h4>
            </div>
            {location ? (
              <div className="card-content-grid">
                <div className="meta-box">
                  <span className="box-label">Product</span>
                  <span className="box-val">{location.satellite_provenance}</span>
                </div>
                <div className="meta-box">
                  <span className="box-label">Product type</span>
                  <span className="box-val">{location.source_description}</span>
                </div>
                <div className="meta-box">
                  <span className="box-label">Product posting</span>
                  <span className="box-val">{location.source_resolution}</span>
                </div>
                <div className="meta-box">
                  <span className="box-label">Analysis grid</span>
                  <span className="box-val">
                    {location.rows} x {location.cols}, {location.cell_size_m} m cells,
                    {` ${location.projection}`}
                  </span>
                </div>
                <div className="meta-box">
                  <span className="box-label">Source tiles</span>
                  <span className="box-val">{location.source_tiles.join(', ')}</span>
                </div>
                <div className="meta-box">
                  <span className="box-label">Attribution</span>
                  <a className="box-val" href={location.license_url} target="_blank" rel="noreferrer">
                    Copernicus product terms
                  </a>
                </div>
                <div className="meta-box">
                  <span className="box-label">Elevation range</span>
                  <span className="box-val">
                    {location.elev_min.toFixed(1)} m to {location.elev_max.toFixed(1)} m
                  </span>
                </div>
              </div>
            ) : (
              <p className="module-desc">Load a location to view its source metadata.</p>
            )}
          </section>

          <section className="inspector-card">
            <div className="card-header">
              <Layers size={16} className="icon-cyan" />
              <h4>Data layout and execution</h4>
            </div>
            <div className="memory-diagram">
              <div className="mem-row">
                <span className="mem-tag">Grid storage:</span>
                <code>
                  {location ? `${location.rows} x ${location.cols}` : 'No grid loaded'} float32 values
                  {location ? ` (${(memoryBytes / 1024).toFixed(1)} KiB)` : ''}
                </code>
              </div>
              <div className="mem-row">
                <span className="mem-tag">Indexing:</span>
                <code>Row-major index = row * number_of_columns + column</code>
              </div>
              <div className="mem-row">
                <span className="mem-tag">Measured parallel version:</span>
                <code>C serial baseline compared with OpenMP shared-memory execution</code>
              </div>
              <div className="mem-row">
                <span className="mem-tag">GPU status:</span>
                <code>CUDA kernels are not run by this local CPU/OpenMP application</code>
              </div>
            </div>
          </section>

          <section className="inspector-card">
            <div className="card-header">
              <Code size={16} className="icon-amber" />
              <h4>Selected algorithm</h4>
            </div>
            {activeTab === 'sun' && (
              <div className="math-block">
                <div className="math-title">Horn 3x3 finite-difference gradient</div>
                <pre className="code-snippet">{`dz/dx = ((east weighted sum) - (west weighted sum)) / (8 * cell_size)
dz/dy = ((south weighted sum) - (north weighted sum)) / (8 * cell_size)
slope = atan(sqrt((dz/dx)^2 + (dz/dy)^2))
hillshade combines slope, aspect, sun azimuth and sun altitude.`}</pre>
              </div>
            )}
            {activeTab === 'viewshed' && (
              <div className="math-block">
                <div className="math-title">Terrain line-of-sight</div>
                <pre className="code-snippet">{`For each target cell, sample cells along the observer-to-target ray.
Compare the target elevation angle with the maximum intervening angle.
Independent target rays expose cell-level parallel work.
OpenMP schedules this irregular workload across shared-memory threads.`}</pre>
              </div>
            )}
            {activeTab === 'flood' && (
              <div className="math-block">
                <div className="math-title">Eight-neighbour seeded propagation</div>
                <pre className="code-snippet">{`Threshold mask: elevation <= minimum_elevation + water_rise
Seeded mask: repeatedly add below-threshold cells touching the prior mask.
Double buffering keeps each iteration's reads separate from its writes.
Disconnected below-threshold cells are reported separately.`}</pre>
              </div>
            )}
          </section>
        </div>

        <div className="inspector-footer">
          <div className="fidelity-badge">
            <ShieldCheck size={16} className="icon-cyan" />
            <span>
              Local CPU and cloud GPU measurements are kept distinct; no local GPU timings are implied.
            </span>
          </div>
          <button className="primary-action-btn" onClick={onClose} style={{ marginTop: 0 }}>
            <span>Close</span>
          </button>
        </div>
      </div>
    </div>
  );
};

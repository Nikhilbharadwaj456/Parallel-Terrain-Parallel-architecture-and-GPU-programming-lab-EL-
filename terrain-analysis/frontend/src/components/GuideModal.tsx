import React from 'react';
import {
  X,
  Globe,
  Mountain,
  Cpu,
  Sun,
  Radio,
  Waves,
  Sliders,
  Sparkles,
  ArrowRight,
} from 'lucide-react';

interface GuideModalProps {
  isOpen: boolean;
  onClose: () => void;
  onStartStep1: () => void;
}

export const GuideModal: React.FC<GuideModalProps> = ({
  isOpen,
  onClose,
  onStartStep1,
}) => {
  if (!isOpen) return null;

  return (
    <div className="guide-modal-backdrop" onClick={onClose}>
      <div className="guide-modal-content" onClick={(e) => e.stopPropagation()}>
        <div className="guide-modal-header">
          <div className="guide-title-row">
            <Sparkles className="icon-emerald" size={24} />
            <h2>Interactive Demonstration Guide</h2>
          </div>
          <button className="guide-close-btn" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        <div className="guide-body">
          <p className="guide-lead">
            Welcome to the <strong>Parallel Terrain Lab</strong>. Follow this three-step workflow:
          </p>

          <div className="guide-steps-list">
            {/* Step 1 */}
            <div className="guide-step-card">
              <div className="guide-step-num">1</div>
              <div className="guide-step-content">
                <div className="guide-step-title">
                  <Globe size={18} className="icon-cyan" />
                  <span>Step 1: Select a location on the globe</span>
                </div>
                <p>
                  Click the globe or enter coordinates. The app requests a centered elevation grid from public
                  Copernicus GLO-30 tiles and shows the tile names, resolution and elevation range. A successful
                  crop is cached locally; ocean areas, unavailable tiles and network failures are reported.
                  The product is a digital surface model, so buildings and vegetation may affect its elevations.
                </p>
              </div>
            </div>

            {/* Step 2 */}
            <div className="guide-step-card">
              <div className="guide-step-num">2</div>
              <div className="guide-step-content">
                <div className="guide-step-title">
                  <Mountain size={18} className="icon-emerald" />
                  <span>Step 2: Explore the selected elevation grid</span>
                </div>
                <p>
                  Adjust the controls to view three analyses computed in the browser from the fetched grid:
                </p>
                <ul className="guide-feature-list">
                  <li>
                    <Sun size={14} className="icon-amber" />
                    <strong>Hillshade:</strong> Change sun direction and the slope threshold to explore Horn-stencil terrain shading.
                  </li>
                  <li>
                    <Radio size={14} className="icon-emerald" />
                    <strong>Viewshed:</strong> Click the raster to move the observer and explore line-of-sight visibility.
                  </li>
                  <li>
                    <Waves size={14} className="icon-cyan" />
                    <strong>Flood:</strong> Change the water rise and seed position to compare thresholded cells with connected eight-neighbour propagation.
                  </li>
                </ul>
              </div>
            </div>

            {/* Step 3 */}
            <div className="guide-step-card">
              <div className="guide-step-num">3</div>
              <div className="guide-step-content">
                <div className="guide-step-title">
                  <Cpu size={18} className="icon-cyan" />
                  <span>Step 3: Review analysis results</span>
                </div>
                <p>
                  Compare local serial/OpenMP results with separately collected CUDA and OpenACC results
                  from a Tesla T4 cloud GPU. This view connects the selected terrain analysis to its
                  live output and matching benchmark, while keeping browser, CPU and cloud timings distinct.
                  Local visualization and CPU results do not require an NVIDIA GPU.
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="guide-modal-footer">
          <button
            className="primary-action-btn"
            onClick={() => {
              onClose();
              onStartStep1();
            }}
          >
            <span>Start Demonstration on Globe</span>
            <ArrowRight size={18} />
          </button>
        </div>
      </div>
    </div>
  );
};

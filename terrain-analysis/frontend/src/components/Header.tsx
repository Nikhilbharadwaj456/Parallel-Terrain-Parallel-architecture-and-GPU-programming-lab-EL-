import React from 'react';
import {
  Globe,
  Mountain,
  Cpu,
  HelpCircle,
  Activity,
  CheckCircle2,
} from 'lucide-react';
import { SystemStatus } from '../types';

interface HeaderProps {
  currentStep: number;
  onSelectStep: (step: number) => void;
  systemStatus: SystemStatus | null;
  onOpenGuide: () => void;
  selectedLocationName: string;
}

export const Header: React.FC<HeaderProps> = ({
  currentStep,
  onSelectStep,
  systemStatus,
  onOpenGuide,
  selectedLocationName,
}) => {
  return (
    <header className="header-container">
      <div className="header-left">
        <div className="logo-badge">
          <Mountain className="icon-emerald" size={24} />
          <div>
            <div className="brand-title">Parallel Terrain Lab</div>
            <div className="brand-sub">Parallel Architecture &amp; GPU Programming</div>
          </div>
        </div>

        <div className="active-location-pill" title={`Active location: ${selectedLocationName}`}>
          <span className="dot-pulse"></span>
          <span className="location-text">
            <strong>{selectedLocationName}</strong>
          </span>
        </div>
      </div>

      {/* Guided 3-Step Navigation */}
      <nav className="stepper-nav">
        <button
          className={`step-btn ${currentStep === 1 ? 'active' : ''}`}
          onClick={() => onSelectStep(1)}
        >
          <span className="step-num">1</span>
          <Globe size={16} />
          <span>Planetary Globe</span>
        </button>

        <div className="step-connector"></div>

        <button
          className={`step-btn ${currentStep === 2 ? 'active' : ''}`}
          onClick={() => onSelectStep(2)}
        >
          <span className="step-num">2</span>
          <Mountain size={16} />
          <span>Terrain Analysis</span>
        </button>

        <div className="step-connector"></div>

        <button
          className={`step-btn ${currentStep === 3 ? 'active' : ''}`}
          onClick={() => onSelectStep(3)}
        >
          <span className="step-num">3</span>
          <Cpu size={16} />
          <span>Analysis Results</span>
        </button>
      </nav>

      <div className="header-right">
        {/* Hardware Status Pill */}
        <div
          className="hw-badge"
          title={
            systemStatus
              ? `${systemStatus.processor}; ${systemStatus.logical_processors} logical processors`
              : 'Local CPU and OpenMP'
          }
        >
          <Activity size={14} className="icon-cyan" />
          <span>CPU / OpenMP</span>
          {systemStatus && <CheckCircle2 size={13} className="icon-emerald" />}
        </div>

        <button
          className="guide-button"
          onClick={onOpenGuide}
          title="Interactive User Walkthrough Guide"
        >
          <HelpCircle size={16} />
          <span>User Guide</span>
        </button>
      </div>
    </header>
  );
};

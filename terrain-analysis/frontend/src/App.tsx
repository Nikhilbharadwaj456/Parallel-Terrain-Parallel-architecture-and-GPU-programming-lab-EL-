import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Header } from './components/Header';
import { GlobeView } from './components/GlobeView';
import { TerrainViewport } from './components/TerrainViewport';
import { ControlPanel } from './components/ControlPanel';
import { TelemetryHUD } from './components/TelemetryHUD';
import { GuideModal } from './components/GuideModal';
import {
  BenchmarkRecord,
  CpuExecutionMode,
  FloodParams,
  GpuBenchmarkProvenance,
  GpuBenchmarkRecord,
  HillshadeParams,
  MpiBenchmarkRecord,
  NativeComparisonResponse,
  PresetLocation,
  ResolvedLocation,
  SystemStatus,
  ViewshedParams,
} from './types';
import {
  FloodMetrics,
  TerrainMetrics,
  ViewshedMetrics,
} from './utils/terrainEngine';
import {
  fetchBenchmarks,
  fetchGpuBenchmarks,
  fetchMpiBenchmarks,
  fetchGlobePresets,
  fetchSystemStatus,
  compareNativeTerrain,
  resolveGlobeLocation,
} from './services/api';

type LiveMetrics = {
  terrain?: TerrainMetrics;
  viewshed?: ViewshedMetrics;
  flood?: FloodMetrics;
};

export const App: React.FC = () => {
  const [currentStep, setCurrentStep] = useState(1);
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [presets, setPresets] = useState<PresetLocation[]>([]);
  const [selectedLocation, setSelectedLocation] = useState<ResolvedLocation | null>(null);
  const [locationLoading, setLocationLoading] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [benchmarks, setBenchmarks] = useState<BenchmarkRecord[]>([]);
  const [mpiBenchmarks, setMpiBenchmarks] = useState<MpiBenchmarkRecord[]>([]);
  const [gpuBenchmarks, setGpuBenchmarks] = useState<GpuBenchmarkRecord[]>([]);
  const [gpuProvenance, setGpuProvenance] = useState<GpuBenchmarkProvenance | null>(null);
  const [activeTab, setActiveTab] = useState<'sun' | 'viewshed' | 'flood'>('sun');
  const [executionMode, setExecutionMode] = useState<CpuExecutionMode>('openmp');
  const [nativeThreads, setNativeThreads] = useState(4);
  const [nativeComparisonState, setNativeComparisonState] = useState<{
    key: string;
    result: NativeComparisonResponse;
  } | null>(null);
  const [nativeComparisonLoading, setNativeComparisonLoading] = useState(false);
  const [nativeComparisonError, setNativeComparisonError] = useState<string | null>(null);
  const [hillshadeParams, setHillshadeParams] = useState<HillshadeParams>({
    azimuth: 315,
    altitude: 45,
    hazardThreshold: 35,
  });
  const [viewshedParams, setViewshedParams] = useState<ViewshedParams>({
    observerRow: 64,
    observerCol: 64,
    eyeHeight: 15,
    maxRadius: 75,
  });
  const [floodParams, setFloodParams] = useState<FloodParams>({
    delta: 10,
    seedRow: 64,
    seedCol: 64,
  });
  const [liveMetrics, setLiveMetrics] = useState<LiveMetrics>({});
  const locationRequestId = useRef(0);
  const comparisonRequestId = useRef(0);

  const loadLocation = useCallback(async (lat: number, lon: number, name?: string) => {
    const requestId = ++locationRequestId.current;
    setLocationLoading(true);
    setLocationError(null);
    setSelectedLocation(null);
    setLiveMetrics({});
    try {
      const location = await resolveGlobeLocation(lat, lon, name);
      if (requestId !== locationRequestId.current) return;
      setSelectedLocation(location);
      setViewshedParams((previous) => ({
        ...previous,
        observerRow: location.highest_cell[0],
        observerCol: location.highest_cell[1],
      }));
      setFloodParams((previous) => ({
        ...previous,
        seedRow: location.lowest_cell[0],
        seedCol: location.lowest_cell[1],
      }));
    } catch (error) {
      if (requestId === locationRequestId.current) {
        setLocationError(
          error instanceof Error ? error.message : 'Could not load real elevation data.'
        );
      }
    } finally {
      if (requestId === locationRequestId.current) setLocationLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void fetchSystemStatus()
      .then((status) => {
        if (active) setSystemStatus(status);
      })
      .catch(() => {
        if (active) setSystemStatus(null);
      });
    void fetchGlobePresets()
      .then((items) => {
        if (active) setPresets(items);
      })
      .catch(() => {
        if (active) setPresets([]);
      });
    void fetchBenchmarks()
      .then((result) => {
        if (active) setBenchmarks(result.benchmark_summary);
      })
      .catch(() => {
        if (active) setBenchmarks([]);
      });
    void fetchMpiBenchmarks()
      .then((result) => {
        if (active) setMpiBenchmarks(result.benchmark_summary);
      })
      .catch(() => {
        if (active) setMpiBenchmarks([]);
      });
    void fetchGpuBenchmarks()
      .then((result) => {
        if (active) {
          setGpuBenchmarks(result.benchmark_summary);
          setGpuProvenance(result.provenance);
        }
      })
      .catch(() => {
        if (active) {
          setGpuBenchmarks([]);
          setGpuProvenance(null);
        }
      });
    void loadLocation(12.35, 75.75, 'kodagu');
    return () => {
      active = false;
      locationRequestId.current += 1;
    };
  }, [loadLocation]);

  const handleSelectPreset = useCallback(
    (preset: PresetLocation) => {
      void loadLocation(preset.lat, preset.lon, preset.id);
    },
    [loadLocation]
  );

  const handleUpdateViewshedObserver = useCallback((row: number, col: number) => {
    setViewshedParams((previous) => ({ ...previous, observerRow: row, observerCol: col }));
  }, []);

  const handleUpdateFloodSeed = useCallback((row: number, col: number) => {
    setFloodParams((previous) => ({ ...previous, seedRow: row, seedCol: col }));
  }, []);

  const handleMetricsUpdate = useCallback((metrics: LiveMetrics) => {
    setLiveMetrics((previous) => ({ ...previous, ...metrics }));
  }, []);

  const selectedWorkload = activeTab === 'sun' ? 'hillshade' : activeTab;
  const activeParameters = activeTab === 'sun'
    ? hillshadeParams
    : activeTab === 'viewshed'
      ? viewshedParams
      : floodParams;
  const comparisonRequestKey = JSON.stringify({
    dataset: selectedLocation?.dataset,
    rows: selectedLocation?.rows,
    cols: selectedLocation?.cols,
    workload: selectedWorkload,
    parameters: activeParameters,
    threads: nativeThreads,
  });
  const comparisonRequestKeyRef = useRef(comparisonRequestKey);
  comparisonRequestKeyRef.current = comparisonRequestKey;
  const nativeComparison = nativeComparisonState?.key === comparisonRequestKey
    ? nativeComparisonState.result
    : null;

  useEffect(() => {
    comparisonRequestId.current += 1;
    setNativeComparisonLoading(false);
    setNativeComparisonError(null);
  }, [comparisonRequestKey]);

  useEffect(() => {
    if (systemStatus) {
      setNativeThreads((threads) => Math.min(threads, systemStatus.logical_processors));
    }
  }, [systemStatus]);

  const runNativeComparison = useCallback(async () => {
    if (!selectedLocation) return;
    const requestId = ++comparisonRequestId.current;
    const requestKey = comparisonRequestKey;
    setNativeComparisonLoading(true);
    setNativeComparisonError(null);
    try {
      const result = await compareNativeTerrain({
        workload: selectedWorkload,
        rows: selectedLocation.rows,
        cols: selectedLocation.cols,
        cell_size_m: selectedLocation.cell_size_m,
        elevations: selectedLocation.grid,
        threads: nativeThreads,
        azimuth: hillshadeParams.azimuth,
        altitude: hillshadeParams.altitude,
        hazard_threshold: hillshadeParams.hazardThreshold,
        observer_row: viewshedParams.observerRow,
        observer_col: viewshedParams.observerCol,
        eye_height: viewshedParams.eyeHeight,
        max_radius: viewshedParams.maxRadius,
        water_rise: floodParams.delta,
        seed_row: floodParams.seedRow,
        seed_col: floodParams.seedCol,
      });
      if (
        requestId === comparisonRequestId.current
        && requestKey === comparisonRequestKeyRef.current
      ) {
        setNativeComparisonState({ key: requestKey, result });
      }
    } catch (error) {
      if (
        requestId === comparisonRequestId.current
        && requestKey === comparisonRequestKeyRef.current
      ) {
        setNativeComparisonError(
          error instanceof Error ? error.message : 'Native CPU comparison failed.'
        );
      }
    } finally {
      if (requestId === comparisonRequestId.current) setNativeComparisonLoading(false);
    }
  }, [
    activeTab,
    comparisonRequestKey,
    selectedLocation,
    nativeThreads,
    hillshadeParams,
    viewshedParams,
    floodParams,
    selectedWorkload,
  ]);

  const headerLocationName = selectedLocation
    ? selectedLocation.region === 'Selected coordinates'
      ? `${Math.abs(selectedLocation.lat).toFixed(2)}°${selectedLocation.lat >= 0 ? 'N' : 'S'}, ${Math.abs(selectedLocation.lon).toFixed(2)}°${selectedLocation.lon >= 0 ? 'E' : 'W'}`
      : selectedLocation.name
    : 'No location loaded';

  return (
    <div className="app-container">
      <Header
        currentStep={currentStep}
        onSelectStep={setCurrentStep}
        systemStatus={systemStatus}
        onOpenGuide={() => setIsGuideOpen(true)}
        selectedLocationName={headerLocationName}
      />

      <main className="main-viewport">
        {currentStep === 1 && (
          <GlobeView
            presets={presets}
            selectedLocation={selectedLocation}
            loading={locationLoading}
            error={locationError}
            onSelectPreset={handleSelectPreset}
            onSelectCoordinate={(lat, lon) => void loadLocation(lat, lon)}
            onProceedToAnalysis={() => setCurrentStep(2)}
          />
        )}

        {currentStep === 2 && (
          <div className="analysis-page-container">
            <TerrainViewport
              location={selectedLocation}
              activeTab={activeTab}
              hillshadeParams={hillshadeParams}
              viewshedParams={viewshedParams}
              floodParams={floodParams}
              onUpdateViewshedObserver={handleUpdateViewshedObserver}
              onUpdateFloodSeed={handleUpdateFloodSeed}
              onMetricsUpdate={handleMetricsUpdate}
            />
            <ControlPanel
              activeTab={activeTab}
              onSelectTab={setActiveTab}
              location={selectedLocation}
              hillshadeParams={hillshadeParams}
              onChangeHillshade={setHillshadeParams}
              viewshedParams={viewshedParams}
              onChangeViewshed={setViewshedParams}
              floodParams={floodParams}
              onChangeFlood={setFloodParams}
              metrics={liveMetrics}
              executionMode={executionMode}
              onSelectExecutionMode={setExecutionMode}
              nativeThreads={nativeThreads}
              maxNativeThreads={Math.max(1, Math.min(systemStatus?.logical_processors ?? 8, 32))}
              onChangeNativeThreads={setNativeThreads}
              nativeComparison={nativeComparison}
              nativeComparisonLoading={nativeComparisonLoading}
              nativeComparisonError={nativeComparisonError}
              onRunNativeComparison={runNativeComparison}
              onProceedToTelemetry={() => setCurrentStep(3)}
            />
          </div>
        )}

        {currentStep === 3 && (
          <TelemetryHUD
            benchmarks={benchmarks}
            mpiBenchmarks={mpiBenchmarks}
            gpuBenchmarks={gpuBenchmarks}
            gpuProvenance={gpuProvenance}
            activeTab={activeTab}
            hillshadeParams={hillshadeParams}
            viewshedParams={viewshedParams}
            floodParams={floodParams}
            liveMetrics={liveMetrics}
            selectedLocation={selectedLocation}
            nativeComparison={nativeComparison}
            onBackToAnalysis={() => setCurrentStep(2)}
          />
        )}
      </main>

      <GuideModal
        isOpen={isGuideOpen}
        onClose={() => setIsGuideOpen(false)}
        onStartStep1={() => {
          setCurrentStep(1);
          setIsGuideOpen(false);
        }}
      />
    </div>
  );
};

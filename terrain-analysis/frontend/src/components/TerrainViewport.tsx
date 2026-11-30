import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as THREE from 'three';
import {
  Layers,
  Eye,
  Box,
  Zap,
  Flame,
  Radio,
  Waves,
  Palette,
  Cpu,
  CheckCircle2,
  Sun as SunIcon,
} from 'lucide-react';
import {
  HillshadeParams,
  ViewshedParams,
  FloodParams,
  ResolvedLocation,
} from '../types';
import {
  computeHillshadeDirect,
  computeViewshedDirect,
  computeFloodDirect,
  TerrainMetrics,
  ViewshedMetrics,
  FloodMetrics,
} from '../utils/terrainEngine';
import { CSArchitectureInspector } from './CSArchitectureInspector';

interface TerrainViewportProps {
  location: ResolvedLocation | null;
  activeTab: 'sun' | 'viewshed' | 'flood';
  hillshadeParams: HillshadeParams;
  viewshedParams: ViewshedParams;
  floodParams: FloodParams;
  onUpdateViewshedObserver: (row: number, col: number) => void;
  onUpdateFloodSeed: (row: number, col: number) => void;
  onMetricsUpdate?: (metrics: {
    terrain?: TerrainMetrics;
    viewshed?: ViewshedMetrics;
    flood?: FloodMetrics;
  }) => void;
}

export const TerrainViewport: React.FC<TerrainViewportProps> = ({
  location,
  activeTab,
  hillshadeParams,
  viewshedParams,
  floodParams,
  onUpdateViewshedObserver,
  onUpdateFloodSeed,
  onMetricsUpdate,
}) => {
  const canvas2DRef = useRef<HTMLCanvasElement>(null);
  const container3DRef = useRef<HTMLDivElement>(null);

  const [viewMode, setViewMode] = useState<'2d' | '3d'>('2d');
  const [useHypsometric, setUseHypsometric] = useState<boolean>(true);
  const [computeTime, setComputeTime] = useState<number>(0.5);
  const [isInspectorOpen, setIsInspectorOpen] = useState<boolean>(false);

  // Elevation data buffer in memory
  const elevationDataRef = useRef<Float32Array | null>(null);
  const gridDimsRef = useRef<{ rows: number; cols: number }>({ rows: 128, cols: 128 });

  // Three.js 3D dynamic objects refs
  const threeSceneRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    terrainGroup: THREE.Group;
    terrainMesh: THREE.Mesh;
    terrainTexture: THREE.CanvasTexture;
    sunMesh: THREE.Mesh;
    dirLight: THREE.DirectionalLight;
    towerGroup: THREE.Group;
    waterPlane: THREE.Mesh;
    rayLines: THREE.LineSegments;
  } | null>(null);

  // Update in-memory elevation array whenever selected location changes
  useEffect(() => {
    if (location?.grid && location.grid.length > 0) {
      elevationDataRef.current = new Float32Array(location.grid);
      gridDimsRef.current = { rows: location.rows || 128, cols: location.cols || 128 };
    } else {
      elevationDataRef.current = null;
      gridDimsRef.current = { rows: 0, cols: 0 };
      if (canvas2DRef.current) {
        canvas2DRef.current.width = 1;
        canvas2DRef.current.height = 1;
      }
      return;
    }
    render2D();
  }, [location]);

  // Fast 2D Canvas Renderer with Hypsometric Topography & Stencil Shading
  const render2D = useCallback(() => {
    const canvas = canvas2DRef.current;
    if (!canvas || !elevationDataRef.current || !location) return;

    const { rows, cols } = gridDimsRef.current;
    if (canvas.width !== cols || canvas.height !== rows) {
      canvas.width = cols;
      canvas.height = rows;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const imgData = ctx.createImageData(cols, rows);
    const rgba = imgData.data;
    const elevations = elevationDataRef.current;
    const cellsize = location.cell_size_m;

    // 1. Compute Base Hillshade & Slope Hazard
    const terrainM = computeHillshadeDirect(
      elevations,
      rows,
      cols,
      cellsize,
      hillshadeParams.azimuth,
      hillshadeParams.altitude,
      hillshadeParams.hazardThreshold,
      rgba
    );

    // Apply Hypsometric Color Ramp if enabled (Valleys: lush green -> Slopes: ochre -> Peaks: rock/snow)
    if (useHypsometric) {
      const minE = location.elev_min;
      const maxE = location.elev_max;
      const span = maxE - minE || 1;

      for (let i = 0; i < rows * cols; i++) {
        const idx = i * 4;
        const isHazard = rgba[idx] === 255 && rgba[idx + 1] < 100;
        if (isHazard) continue;

        const shadeRatio = rgba[idx] / 255.0; // 0.0 to 1.0 from Horn hillshade
        const normElev = Math.max(0, Math.min(1, (elevations[i] - minE) / span));

        let r = 0, g = 0, b = 0;
        if (normElev < 0.25) {
          // Lush Valley Green
          const t = normElev / 0.25;
          r = 30 + t * 40;
          g = 110 + t * 45;
          b = 45 + t * 15;
        } else if (normElev < 0.55) {
          // Terraced Mid-Slope Amber / Ochre
          const t = (normElev - 0.25) / 0.30;
          r = 70 + t * 85;
          g = 155 - t * 25;
          b = 60 - t * 20;
        } else if (normElev < 0.85) {
          // Rugged Mountain Ridge Ochre / Slate
          const t = (normElev - 0.55) / 0.30;
          r = 155 + t * 30;
          g = 130 - t * 30;
          b = 40 + t * 40;
        } else {
          // High Summit Rock / Alpine Snow
          const t = (normElev - 0.85) / 0.15;
          r = 185 + t * 65;
          g = 180 + t * 70;
          b = 185 + t * 70;
        }

        // Multiply with Horn stencil Lambertian shading
        rgba[idx]     = Math.floor(r * shadeRatio * 1.15);
        rgba[idx + 1] = Math.floor(g * shadeRatio * 1.15);
        rgba[idx + 2] = Math.floor(b * shadeRatio * 1.15);
      }
    }

    let vMetrics: ViewshedMetrics | undefined;
    let fMetrics: FloodMetrics | undefined;

    // 2. Layer Viewshed if active
    if (activeTab === 'viewshed') {
      vMetrics = computeViewshedDirect(
        elevations,
        rows,
        cols,
        viewshedParams.observerRow,
        viewshedParams.observerCol,
        viewshedParams.eyeHeight,
        viewshedParams.maxRadius,
        rgba
      );
    }

    // 3. Layer Flood Simulation if active
    if (activeTab === 'flood') {
      const minElev = location.elev_min;
      fMetrics = computeFloodDirect(
        elevations,
        rows,
        cols,
        minElev,
        floodParams.delta,
        floodParams.seedRow,
        floodParams.seedCol,
        rgba
      );
    }

    ctx.putImageData(imgData, 0, 0);

    // Update Three.js 3D texture if 3D scene exists
    if (threeSceneRef.current) {
      threeSceneRef.current.terrainTexture.needsUpdate = true;
    }

    const totalTime = (terrainM.calcTimeMs + (vMetrics?.calcTimeMs || 0) + (fMetrics?.calcTimeMs || 0));
    setComputeTime(Math.round(totalTime * 100) / 100);

    if (onMetricsUpdate) {
      onMetricsUpdate({
        terrain: terrainM,
        viewshed: vMetrics,
        flood: fMetrics,
      });
    }
  }, [
    activeTab,
    useHypsometric,
    hillshadeParams.azimuth,
    hillshadeParams.altitude,
    hillshadeParams.hazardThreshold,
    viewshedParams.observerRow,
    viewshedParams.observerCol,
    viewshedParams.eyeHeight,
    viewshedParams.maxRadius,
    floodParams.delta,
    floodParams.seedRow,
    floodParams.seedCol,
    location,
    onMetricsUpdate,
  ]);

  // Trigger 2D render on parameter change
  useEffect(() => {
    render2D();
  }, [render2D]);

  // Click on Canvas to interactively relocate Observer or Flood Seed
  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvas2DRef.current;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const { rows, cols } = gridDimsRef.current;
    const clickCol = Math.max(0, Math.min(cols - 1, Math.floor((x / rect.width) * cols)));
    const clickRow = Math.max(0, Math.min(rows - 1, Math.floor((y / rect.height) * rows)));

    if (activeTab === 'viewshed') {
      onUpdateViewshedObserver(clickRow, clickCol);
    } else if (activeTab === 'flood') {
      onUpdateFloodSeed(clickRow, clickCol);
    }
  };

  // =========================================================================
  // TRUE 3D INTERACTIVE PERSPECTIVE VIEWPORT (LIVE TEXTURE + SUN + TOWER + WATER)
  // =========================================================================
  useEffect(() => {
    if (viewMode !== '3d' || !location || !container3DRef.current || !elevationDataRef.current || !canvas2DRef.current) {
      return;
    }

    const container = container3DRef.current;
    let w = container.clientWidth || 600;
    let h = container.clientHeight || 500;
    if (w < 100 || h < 100) {
      const parent = container.parentElement;
      w = parent && parent.clientWidth > 100 ? parent.clientWidth : 650;
      h = parent && parent.clientHeight > 100 ? parent.clientHeight : 520;
    }

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x070c1a);

    const camera = new THREE.PerspectiveCamera(45, w / h, 1, 3000);
    camera.up.set(0, 0, 1);
    camera.position.set(0, -170, 130);
    camera.lookAt(0, 0, 15);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setSize(w, h);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    const { rows, cols } = gridDimsRef.current;
    const elevations = elevationDataRef.current;

    // 1. Terrain Mesh Geometry
    const geo = new THREE.PlaneGeometry(160, 160, cols - 1, rows - 1);
    const pos = geo.attributes.position;

    let minE = Infinity;
    let maxE = -Infinity;
    for (let i = 0; i < elevations.length; i++) {
      if (elevations[i] < minE) minE = elevations[i];
      if (elevations[i] > maxE) maxE = elevations[i];
    }
    const elevSpan = maxE - minE || 1;
    const elevationScale = 38.0;

    for (let i = 0; i < pos.count; i++) {
      const e = elevations[i] || minE;
      pos.setZ(i, ((e - minE) / elevSpan) * elevationScale);
    }
    geo.computeVertexNormals();

    // DYNAMIC CANVAS TEXTURE Draped Directly on the 3D Slopes
    const canvasTexture = new THREE.CanvasTexture(canvas2DRef.current);
    canvasTexture.minFilter = THREE.LinearFilter;
    canvasTexture.magFilter = THREE.LinearFilter;
    canvasTexture.needsUpdate = true;

    const mat = new THREE.MeshLambertMaterial({
      map: canvasTexture,
      wireframe: false,
    });

    const terrainMesh = new THREE.Mesh(geo, mat);
    const terrainGroup = new THREE.Group();
    terrainGroup.add(terrainMesh);
    scene.add(terrainGroup);

    // 2. Visible 3D Celestial Sun Sphere
    const sunGeo = new THREE.SphereGeometry(6.0, 32, 32);
    const sunMat = new THREE.MeshBasicMaterial({ color: 0xffea88 });
    const sunMesh = new THREE.Mesh(sunGeo, sunMat);
    scene.add(sunMesh);

    // Directional Sunlight
    const dirLight = new THREE.DirectionalLight(0xfff7ea, 2.2);
    scene.add(dirLight);

    const ambLight = new THREE.AmbientLight(0xffffff, 1.2);
    scene.add(ambLight);

    // 3. Illustrative 3D observer mast
    const towerGroup = new THREE.Group();
    const mastGeo = new THREE.CylinderGeometry(0.8, 1.8, 14, 8);
    mastGeo.rotateX(Math.PI / 2);
    const mastMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      metalness: 0.8,
      roughness: 0.2,
    });
    const mastMesh = new THREE.Mesh(mastGeo, mastMat);
    mastMesh.position.z = 7;
    towerGroup.add(mastMesh);

    // Red Obstacle Light on Mast Top
    const beaconGeo = new THREE.SphereGeometry(1.6, 16, 16);
    const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2222 });
    const beaconMesh = new THREE.Mesh(beaconGeo, beaconMat);
    beaconMesh.position.z = 14;
    towerGroup.add(beaconMesh);
    terrainGroup.add(towerGroup);

    // 4. Radar Line-of-Sight Laser Ray Lines
    const rayGeo = new THREE.BufferGeometry();
    const rayCount = 32;
    const rayVertices = new Float32Array(rayCount * 6);
    rayGeo.setAttribute('position', new THREE.BufferAttribute(rayVertices, 3));
    const rayMat = new THREE.LineBasicMaterial({
      color: 0x00ff88,
      transparent: true,
      opacity: 0.6,
    });
    const rayLines = new THREE.LineSegments(rayGeo, rayMat);
    terrainGroup.add(rayLines);

    // 5. Physical 3D Water Volume Plane for Flood Simulation
    const waterGeo = new THREE.PlaneGeometry(165, 165);
    const waterMat = new THREE.MeshPhongMaterial({
      color: 0x0088ff,
      transparent: true,
      opacity: 0.65,
      shininess: 90,
      specular: new THREE.Color(0xaaccff),
    });
    const waterPlane = new THREE.Mesh(waterGeo, waterMat);
    terrainGroup.add(waterPlane);

    threeSceneRef.current = {
      scene,
      camera,
      renderer,
      terrainGroup,
      terrainMesh,
      terrainTexture: canvasTexture,
      sunMesh,
      dirLight,
      towerGroup,
      waterPlane,
      rayLines,
    };

    // Orbit Controls via Mouse Drag
    let isDragging = false;
    let prevX = 0;
    let prevY = 0;

    const onDown = (e: MouseEvent) => {
      isDragging = true;
      prevX = e.clientX;
      prevY = e.clientY;
    };
    const onMove = (e: MouseEvent) => {
      if (!isDragging) return;
      const dx = e.clientX - prevX;
      const dy = e.clientY - prevY;
      prevX = e.clientX;
      prevY = e.clientY;
      terrainGroup.rotation.z += dx * 0.008;
      terrainGroup.rotation.x = Math.max(-0.85, Math.min(0.85, terrainGroup.rotation.x + dy * 0.008));
    };
    const onUp = () => {
      isDragging = false;
    };

    const dom = renderer.domElement;
    dom.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      camera.position.z = Math.max(50, Math.min(320, camera.position.z + e.deltaY * 0.15));
      camera.position.y = Math.max(-360, Math.min(-60, camera.position.y - e.deltaY * 0.15));
    };
    dom.addEventListener('wheel', onWheel, { passive: false });

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 50 && height > 50) {
          camera.aspect = width / height;
          camera.updateProjectionMatrix();
          renderer.setSize(width, height);
        }
      }
    });
    ro.observe(container);

    let animId: number;
    let clock = new THREE.Clock();

    const animate = () => {
      animId = requestAnimationFrame(animate);
      const elapsed = clock.getElapsedTime();

      // Pulsate beacon light
      beaconMesh.scale.setScalar(1.0 + Math.sin(elapsed * 6) * 0.3);

      renderer.render(scene, camera);
    };
    animate();

    return () => {
      ro.disconnect();
      cancelAnimationFrame(animId);
      dom.removeEventListener('mousedown', onDown);
      dom.removeEventListener('wheel', onWheel);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (container && dom && container.contains(dom)) {
        container.removeChild(dom);
      }
      renderer.dispose();
      threeSceneRef.current = null;
    };
  }, [viewMode, location]);

  // Synchronize 3D Dynamic Objects (Sun position, Tower mast, Water plane)
  useEffect(() => {
    if (!threeSceneRef.current || !elevationDataRef.current) return;
    const { sunMesh, dirLight, towerGroup, waterPlane, rayLines, terrainTexture } = threeSceneRef.current;
    const { rows, cols } = gridDimsRef.current;
    const elevations = elevationDataRef.current;

    let minE = Infinity;
    let maxE = -Infinity;
    for (let i = 0; i < elevations.length; i++) {
      if (elevations[i] < minE) minE = elevations[i];
      if (elevations[i] > maxE) maxE = elevations[i];
    }
    const elevSpan = maxE - minE || 1;
    const elevationScale = 38.0;

    // Update Sun Position matching Azimuth & Altitude
    const zenithRad = ((90.0 - hillshadeParams.altitude) * Math.PI) / 180.0;
    const azimuthRad = (hillshadeParams.azimuth * Math.PI) / 180.0;
    const sunDist = 180;
    const sx = Math.sin(azimuthRad) * Math.sin(zenithRad) * sunDist;
    const sy = -Math.cos(azimuthRad) * Math.sin(zenithRad) * sunDist;
    const sz = Math.cos(zenithRad) * sunDist + 20;

    sunMesh.position.set(sx, sy, sz);
    dirLight.position.set(sx, sy, sz);

    // Update Tower Position matching Viewshed Observer
    const rObs = viewshedParams.observerRow;
    const cObs = viewshedParams.observerCol;
    const obsX = ((cObs / (cols - 1)) - 0.5) * 160;
    const obsY = -((rObs / (rows - 1)) - 0.5) * 160;
    const obsElev = elevations[rObs * cols + cObs] || minE;
    const obsZ = ((obsElev - minE) / elevSpan) * elevationScale;

    towerGroup.position.set(obsX, obsY, obsZ);
    towerGroup.visible = (activeTab === 'viewshed');

    // Update 3D Radar Rays
    if (activeTab === 'viewshed') {
      rayLines.visible = true;
      const rayPos = rayLines.geometry.attributes.position.array as Float32Array;
      const rayCount = 32;
      for (let k = 0; k < rayCount; k++) {
        const angle = (k / rayCount) * Math.PI * 2;
        const rad = 45;
        const idx = k * 6;
        // Start at mast beacon
        rayPos[idx]     = obsX;
        rayPos[idx + 1] = obsY;
        rayPos[idx + 2] = obsZ + 14;
        // End outward
        rayPos[idx + 3] = obsX + Math.cos(angle) * rad;
        rayPos[idx + 4] = obsY + Math.sin(angle) * rad;
        rayPos[idx + 5] = Math.max(obsZ - 5, obsZ + Math.sin(angle * 2) * 8);
      }
      rayLines.geometry.attributes.position.needsUpdate = true;
    } else {
      rayLines.visible = false;
    }

    // Update 3D Water Volume Elevation matching Flood Delta
    if (activeTab === 'flood') {
      waterPlane.visible = true;
      const floodElev = minE + floodParams.delta;
      const waterZ = Math.max(0.5, ((floodElev - minE) / elevSpan) * elevationScale);
      waterPlane.position.set(0, 0, waterZ);
    } else {
      waterPlane.visible = false;
    }

    terrainTexture.needsUpdate = true;
  }, [
    activeTab,
    viewMode,
    hillshadeParams.azimuth,
    hillshadeParams.altitude,
    viewshedParams.observerRow,
    viewshedParams.observerCol,
    floodParams.delta,
  ]);

  return (
    <div className="terrain-viewport-card">
      {/* Viewport Top Bar */}
      <div className="viewport-header">
        <div className="viewport-title-group">
          <Layers size={18} className="icon-emerald" />
          <div className="viewport-title">
            {activeTab === 'sun' && 'Surface Morphometry & 3D Celestial Shading'}
            {activeTab === 'viewshed' && 'Line-of-Sight Viewshed Raymarching & Mast Relays'}
            {activeTab === 'flood' && 'Cellular Automata 3D Hydrological Inundation'}
          </div>
        </div>

        <div className="viewport-actions">
          {/* Hypsometric Tint Toggle */}
          <button
            className={`toggle-btn ${useHypsometric ? 'active' : ''}`}
            onClick={() => setUseHypsometric(!useHypsometric)}
            title="Toggle between an elevation color ramp and grayscale relief"
          >
            <Palette size={14} />
            <span>{useHypsometric ? 'Elevation Colors' : 'Grayscale Relief'}</span>
          </button>

          {/* 2D / 3D Switcher */}
          <div className="view-mode-toggle">
            <button
              className={`toggle-btn ${viewMode === '2d' ? 'active' : ''}`}
              onClick={() => setViewMode('2d')}
            >
              <Eye size={14} />
              <span>2D Ortho Raster</span>
            </button>
            <button
              className={`toggle-btn ${viewMode === '3d' ? 'active' : ''}`}
              onClick={() => setViewMode('3d')}
            >
              <Box size={14} />
              <span>3D Mesh Relief</span>
            </button>
          </div>

          {/* CS Architecture & Math Inspector Button */}
          <button
            className="guide-button"
            onClick={() => setIsInspectorOpen(true)}
            title="Inspect the selected data source and analysis methods"
          >
            <Cpu size={14} className="icon-cyan" />
            <span>CS Architecture Inspector</span>
          </button>

          {/* Performance HUD pill */}
          <div className="viewport-perf-pill" title="Single-threaded JavaScript visualization time">
            <Zap size={13} className="icon-amber" />
            <span>Browser JS: {computeTime} ms</span>
          </div>
        </div>
      </div>

      {/* Main Viewport Canvas Container */}
      <div className="viewport-canvas-container">
        {!location && (
          <div className="viewport-no-data" role="status">
            Select a location and load a complete elevation grid before running an analysis.
          </div>
        )}
        <div
          className="canvas-2d-wrapper"
          style={{ display: viewMode === '2d' ? 'flex' : 'none' }}
        >
          <canvas
            ref={canvas2DRef}
            className="terrain-canvas"
            onClick={handleCanvasClick}
          />

          <div className="canvas-interaction-hint">
            {activeTab === 'viewshed' && (
              <>
                <Radio size={14} className="icon-emerald" />
                <span>Click anywhere on the map to relocate Tower Transmitter</span>
              </>
            )}
            {activeTab === 'flood' && (
              <>
                <Waves size={14} className="icon-cyan" />
                <span>Click anywhere on the map to position Water Source Seed</span>
              </>
            )}
            {activeTab === 'sun' && (
              <>
                <Flame size={14} className="icon-amber" />
                <span>Red marks cells at or above {hillshadeParams.hazardThreshold} degrees slope</span>
              </>
            )}
          </div>
        </div>

        <div
          className="canvas-3d-wrapper"
          ref={container3DRef}
          style={{ display: viewMode === '3d' ? 'block' : 'none' }}
        >
          <div className="canvas-interaction-hint">
            {activeTab === 'sun' && (
              <>
                <SunIcon size={14} className="icon-amber" />
                <span>Adjust sun angles to update the hillshade overlay on the 3D grid</span>
              </>
            )}
            {activeTab === 'viewshed' && (
              <>
                <Radio size={14} className="icon-emerald" />
                <span>Illustrative observer and rays show the selected viewshed position</span>
              </>
            )}
            {activeTab === 'flood' && (
              <>
                <Waves size={14} className="icon-cyan" />
                <span>Illustrative water plane; the 2D layer marks connected and disconnected cells</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Viewport Bottom Legend */}
      <div className="viewport-legend-bar">
        {activeTab === 'sun' && (
          <>
            <div className="legend-item">
              <span className="legend-swatch swatch-gray"></span>
              <span>{useHypsometric ? 'Hypsometric Shaded Topography' : 'Lambertian Relief'}</span>
            </div>
            <div className="legend-item">
              <span className="legend-swatch swatch-red"></span>
              <span>Slope threshold (&ge;{hillshadeParams.hazardThreshold} degrees)</span>
            </div>
            <div className="legend-item">
              <span className="legend-swatch swatch-sun"></span>
              <span>Solar Coordinates: Az {hillshadeParams.azimuth}° &bull; Alt {hillshadeParams.altitude}°</span>
            </div>
          </>
        )}
        {activeTab === 'viewshed' && (
          <>
            <div className="legend-item">
              <span className="legend-swatch swatch-green"></span>
              <span>Line-of-Sight Visible Envelope</span>
            </div>
            <div className="legend-item">
              <span className="legend-swatch swatch-dark"></span>
              <span>Terrain Shadow Occlusions</span>
            </div>
            <div className="legend-item">
              <span className="legend-swatch swatch-red-beacon"></span>
              <span>Illustrative observer mast ({viewshedParams.eyeHeight} m)</span>
            </div>
          </>
        )}
        {activeTab === 'flood' && (
          <>
            <div className="legend-item">
              <span className="legend-swatch swatch-blue"></span>
              <span>Connected flood cells</span>
            </div>
            <div className="legend-item">
              <span className="legend-swatch swatch-orange"></span>
              <span>Below-threshold cells disconnected from the seed</span>
            </div>
            <div className="legend-item">
              <span className="legend-swatch swatch-cyan-seed"></span>
              <span>Flood seed (+{floodParams.delta} m)</span>
            </div>
          </>
        )}
      </div>

      {/* CS Architecture & Provenance Modal */}
      <CSArchitectureInspector
        isOpen={isInspectorOpen}
        onClose={() => setIsInspectorOpen(false)}
        location={location}
        activeTab={activeTab}
      />
    </div>
  );
};

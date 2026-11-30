import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as THREE from 'three';
import {
  Compass,
  MapPin,
  ArrowRight,
  Navigation,
  Globe2,
  Sparkles,
  Crosshair,
  Search,
} from 'lucide-react';
import { PresetLocation, ResolvedLocation } from '../types';

interface GlobeViewProps {
  presets: PresetLocation[];
  selectedLocation: ResolvedLocation | null;
  loading: boolean;
  error: string | null;
  onSelectPreset: (preset: PresetLocation) => void;
  onSelectCoordinate: (lat: number, lon: number) => void;
  onProceedToAnalysis: () => void;
}

export const GlobeView: React.FC<GlobeViewProps> = ({
  presets,
  selectedLocation,
  loading,
  error,
  onSelectPreset,
  onSelectCoordinate,
  onProceedToAnalysis,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [clickedCoord, setClickedCoord] = useState<{ lat: number; lon: number } | null>(
    selectedLocation ? { lat: selectedLocation.lat, lon: selectedLocation.lon } : { lat: 12.35, lon: 75.75 }
  );

  // Manual Coordinate Input State
  const [inputLat, setInputLat] = useState<string>(selectedLocation ? String(selectedLocation.lat) : '12.35');
  const [inputLon, setInputLon] = useState<string>(selectedLocation ? String(selectedLocation.lon) : '75.75');
  const [coordinateError, setCoordinateError] = useState<string | null>(null);

  // Ref to hold rotation animation function
  const flyToRef = useRef<((lat: number, lon: number) => void) | null>(null);

  useEffect(() => {
    if (loading) setCoordinateError(null);
  }, [loading]);

  const handleManualSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const lat = parseFloat(inputLat);
    const lon = parseFloat(inputLon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      setCoordinateError('Enter a latitude from -90 to 90 and longitude from -180 to 180.');
      return;
    }
    setCoordinateError(null);
    setClickedCoord({ lat, lon });
    if (flyToRef.current) flyToRef.current(lat, lon);
    onSelectCoordinate(lat, lon);
  };

  useEffect(() => {
    if (!containerRef.current) return;

    const width = containerRef.current.clientWidth;
    const height = containerRef.current.clientHeight;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x050814);

    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 1000);
    camera.position.set(0, 0, 215);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    containerRef.current.appendChild(renderer.domElement);

    // Deep Starfield Background
    const starsGeo = new THREE.BufferGeometry();
    const starCount = 1200;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount * 3; i++) {
      starPos[i] = (Math.random() - 0.5) * 800;
    }
    starsGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starsMat = new THREE.PointsMaterial({
      color: 0x6495ed,
      size: 1.1,
      transparent: true,
      opacity: 0.65,
    });
    const starField = new THREE.Points(starsGeo, starsMat);
    scene.add(starField);

    // Textured 3D Earth globe for coordinate selection
    const globeRadius = 65;
    const globeGeo = new THREE.SphereGeometry(globeRadius, 64, 64);

    const textureLoader = new THREE.TextureLoader();
    const earthTexture = textureLoader.load(
      '/textures/earth.jpg',
      () => {
        // Texture loaded
      },
      undefined,
      (err) => {
        console.warn('Texture load fallback:', err);
      }
    );
    earthTexture.colorSpace = THREE.SRGBColorSpace;

    const globeMat = new THREE.MeshBasicMaterial({ map: earthTexture });
    const globe = new THREE.Mesh(globeGeo, globeMat);
    scene.add(globe);

    // Atmospheric Scattering Halo
    const atmosGeo = new THREE.SphereGeometry(globeRadius * 1.03, 64, 64);
    const atmosMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.14,
      side: THREE.BackSide,
    });
    const atmosphere = new THREE.Mesh(atmosGeo, atmosMat);
    scene.add(atmosphere);

    // =========================================================================
    // VIVID ANIMATED LANDMARK BEACON (ATTACHED DIRECTLY TO EARTH CRUST)
    // =========================================================================
    const markerGroup = new THREE.Group();

    // 1. Base Target Ring on Surface
    const ringGeo = new THREE.RingGeometry(2.0, 4.0, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x00ff88,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    markerGroup.add(ringMesh);

    // 2. Pulsing Expanding Radar Wave
    const pulseGeo = new THREE.RingGeometry(2.0, 4.5, 32);
    pulseGeo.rotateX(-Math.PI / 2);
    const pulseMat = new THREE.MeshBasicMaterial({
      color: 0x00ffff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.7,
    });
    const pulseMesh = new THREE.Mesh(pulseGeo, pulseMat);
    markerGroup.add(pulseMesh);

    // 3. Vertical Needle Mast
    const mastGeo = new THREE.CylinderGeometry(0.6, 1.2, 9.0, 16);
    mastGeo.rotateX(Math.PI / 2);
    const mastMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x00ff88,
      emissiveIntensity: 0.6,
      metalness: 0.8,
    });
    const mastMesh = new THREE.Mesh(mastGeo, mastMat);
    mastMesh.position.z = 4.5;
    markerGroup.add(mastMesh);

    // 4. Intense Glowing Beacon Head
    const headGeo = new THREE.SphereGeometry(2.2, 16, 16);
    const headMat = new THREE.MeshBasicMaterial({
      color: 0x00ffaa,
    });
    const headMesh = new THREE.Mesh(headGeo, headMat);
    headMesh.position.z = 9.0;
    markerGroup.add(headMesh);

    // Point Light on Beacon
    const beaconLight = new THREE.PointLight(0x00ffaa, 2.0, 30);
    beaconLight.position.z = 9.0;
    markerGroup.add(beaconLight);

    // Crucial: add markerGroup directly to globe so it stays glued to Earth's surface!
    globe.add(markerGroup);

    // Helper: Position Marker on Globe Sphere using Latitude and Longitude
    const updateMarkerPosition = (lat: number, lon: number) => {
      const phi = (90 - lat) * (Math.PI / 180);
      const theta = (lon + 180) * (Math.PI / 180);

      const x = -(globeRadius + 0.5) * Math.sin(phi) * Math.cos(theta);
      const y = (globeRadius + 0.5) * Math.cos(phi);
      const z = (globeRadius + 0.5) * Math.sin(phi) * Math.sin(theta);

      markerGroup.position.set(x, y, z);
      markerGroup.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 0, 1),
        new THREE.Vector3(x, y, z).normalize()
      );
    };

    // Lighting
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.95);
    scene.add(ambientLight);

    const sunLight = new THREE.DirectionalLight(0xfff7ea, 2.2);
    sunLight.position.set(160, 100, 160);
    scene.add(sunLight);

    // Interaction State
    let isDragging = false;
    let startMouseX = 0;
    let startMouseY = 0;
    let hasDragged = false;
    let prevMouseX = 0;
    let prevMouseY = 0;
    let targetRotationX = 0.2;
    let targetRotationY = -1.5;
    let autoRotate = false; // Disable auto-rotate so user clicks stay locked on target

    // FLY-TO ANIMATION: Centers Globe on Target Coordinate
    const flyToCoordinate = (lat: number, lon: number) => {
      const phi = (90 - lat) * (Math.PI / 180);
      const theta = (lon + 180) * (Math.PI / 180);
      const x = -(globeRadius) * Math.sin(phi) * Math.cos(theta);
      const y = globeRadius * Math.cos(phi);
      const z = globeRadius * Math.sin(phi) * Math.sin(theta);

      // Spherical rotation to point (x, y, z) towards camera (+Z axis)
      targetRotationY = -Math.atan2(x, z);
      targetRotationX = (lat * Math.PI) / 180;
      autoRotate = false;
      updateMarkerPosition(lat, lon);
    };

    flyToRef.current = flyToCoordinate;

    // Center on initial location (Kodagu)
    const initLat = clickedCoord?.lat ?? 12.35;
    const initLon = clickedCoord?.lon ?? 75.75;
    flyToCoordinate(initLat, initLon);

    const raycaster = new THREE.Raycaster();
    const mouse = new THREE.Vector2();

    const onMouseDown = (e: MouseEvent) => {
      isDragging = true;
      hasDragged = false;
      autoRotate = false;
      startMouseX = e.clientX;
      startMouseY = e.clientY;
      prevMouseX = e.clientX;
      prevMouseY = e.clientY;
    };

    const onMouseMove = (e: MouseEvent) => {
      if (!isDragging) return;
      const moveDist = Math.hypot(e.clientX - startMouseX, e.clientY - startMouseY);
      if (moveDist > 5) {
        hasDragged = true;
      }

      const deltaX = e.clientX - prevMouseX;
      const deltaY = e.clientY - prevMouseY;
      prevMouseX = e.clientX;
      prevMouseY = e.clientY;

      targetRotationY += deltaX * 0.005;
      targetRotationX += deltaY * 0.005;
      targetRotationX = Math.max(-Math.PI / 2.2, Math.min(Math.PI / 2.2, targetRotationX));
    };

    const onMouseUp = () => {
      isDragging = false;
    };

    // RAYCASTER: Detect Click on Any Real Point on Planet Earth
    const onClick = (e: MouseEvent) => {
      // If user was rotating/dragging the globe, DO NOT move the beacon!
      if (hasDragged) {
        return;
      }

      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(mouse, camera);
      const intersects = raycaster.intersectObject(globe);

      if (intersects.length > 0) {
        const point = intersects[0].point;
        const localPoint = globe.worldToLocal(point.clone()).normalize();

        // Spherical trigonometry to Lat/Lon
        const lat = Math.asin(localPoint.y) * (180 / Math.PI);
        const lon = Math.atan2(localPoint.z, -localPoint.x) * (180 / Math.PI) - 180;
        const normalizedLon = lon < -180 ? lon + 360 : lon > 180 ? lon - 360 : lon;

        const roundedLat = Math.round(lat * 100) / 100;
        const roundedLon = Math.round(normalizedLon * 100) / 100;

        setClickedCoord({ lat: roundedLat, lon: roundedLon });
        setInputLat(roundedLat.toFixed(2));
        setInputLon(roundedLon.toFixed(2));
        flyToCoordinate(roundedLat, roundedLon);
        onSelectCoordinate(roundedLat, roundedLon);
      }
    };

    const domElement = renderer.domElement;
    domElement.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    domElement.addEventListener('click', onClick);

    let animId: number;
    const clock = new THREE.Clock();

    const animate = () => {
      animId = requestAnimationFrame(animate);
      const elapsed = clock.getElapsedTime();

      if (autoRotate && !isDragging) {
        targetRotationY += 0.0012;
      }

      // Smooth interpolation to target orientation
      globe.rotation.y += (targetRotationY - globe.rotation.y) * 0.08;
      globe.rotation.x += (targetRotationX - globe.rotation.x) * 0.08;

      // Pulse animation for marker
      const pulseScale = 1.0 + (elapsed * 2.5 % 2.5);
      pulseMesh.scale.set(pulseScale, pulseScale, 1.0);
      (pulseMesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.9 - (pulseScale - 1.0) / 2.5);

      headMesh.scale.setScalar(1.0 + Math.sin(elapsed * 5.0) * 0.25);

      renderer.render(scene, camera);
    };

    animate();

    const onResize = () => {
      if (!containerRef.current) return;
      const w = containerRef.current.clientWidth;
      const h = containerRef.current.clientHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    return () => {
      cancelAnimationFrame(animId);
      domElement.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      domElement.removeEventListener('click', onClick);
      window.removeEventListener('resize', onResize);
      domElement.remove();
      renderer.dispose();
      flyToRef.current = null;
    };
  }, []);

  // When selectedLocation changes from preset click, smoothly fly to that location!
  useEffect(() => {
    if (selectedLocation && flyToRef.current) {
      setClickedCoord({ lat: selectedLocation.lat, lon: selectedLocation.lon });
      setInputLat(String(selectedLocation.lat));
      setInputLon(String(selectedLocation.lon));
      flyToRef.current(selectedLocation.lat, selectedLocation.lon);
    }
  }, [selectedLocation]);

  return (
    <div className="globe-page-container">
      {/* 3D Canvas Viewport */}
      <div className="globe-canvas-wrapper" ref={containerRef}>
        <div className="globe-guidance-pill">
          <Globe2 size={18} className="icon-emerald" />
          <span>
            <strong>Interactive Earth globe:</strong> Select a point to request real Copernicus GLO-30 elevation data, or choose a landmark below.
          </span>
        </div>
      </div>

      {/* Side / Bottom Planetary Selection HUD */}
      <div className="globe-hud-panel">
        <div className="hud-header">
          <div className="hud-title-row">
            <Compass className="icon-cyan" size={20} />
            <h3>Target Topographic Quadrangle</h3>
          </div>
          <span className="coord-badge">
            {clickedCoord
              ? `${Math.abs(clickedCoord.lat).toFixed(2)}° ${
                  clickedCoord.lat >= 0 ? 'N' : 'S'
                }, ${Math.abs(clickedCoord.lon).toFixed(2)}° ${
                  clickedCoord.lon >= 0 ? 'E' : 'W'
                }`
              : '12.35° N, 75.75° E'}
          </span>
        </div>

        {/* Manual Coordinate Entry Tool */}
        <form className="manual-coord-card" onSubmit={handleManualSubmit}>
          <div className="manual-coord-title">
            <Search size={14} className="icon-cyan" />
            <span>Enter Coordinates Manually:</span>
          </div>
          <div className="manual-inputs-row">
            <div className="coord-input-wrap">
              <label>Latitude (°N/S)</label>
              <input
                type="number"
                step="0.001"
                min="-90"
                max="90"
                value={inputLat}
                onChange={(e) => setInputLat(e.target.value)}
                placeholder="e.g. 12.35"
              />
            </div>
            <div className="coord-input-wrap">
              <label>Longitude (°E/W)</label>
              <input
                type="number"
                step="0.001"
                min="-180"
                max="180"
                value={inputLon}
                onChange={(e) => setInputLon(e.target.value)}
                placeholder="e.g. 75.75"
              />
            </div>
            <button type="submit" className="coord-submit-btn">
              <Crosshair size={13} />
              <span>Target</span>
            </button>
          </div>
        </form>

        {/* Selected Location Card with Provenance */}
        <div className="location-info-card">
          <div className="loc-title-row">
            <MapPin className="icon-emerald" size={20} />
            <div className="loc-name">
              {selectedLocation?.name || 'Kodagu (Western Ghats), Karnataka'}
            </div>
          </div>
          <div className="loc-region">
            {selectedLocation?.region || 'Choose a location to load elevation data'}
          </div>

          {(coordinateError || error) && (
            <div className="location-error" role="alert">
              {coordinateError || error}
            </div>
          )}
          {loading && (
            <div className="location-loading" role="status">
              Fetching and verifying the GLO-30 elevation grid...
            </div>
          )}

          <div className="loc-meta-grid">
            <div className="loc-meta-item">
              <span className="meta-label">Data product</span>
              <span className="meta-val">
                {selectedLocation?.biome || 'Copernicus GLO-30 DSM'}
              </span>
            </div>
            <div className="loc-meta-item">
              <span className="meta-label">Elevation range</span>
              <span className="meta-val highlight-cyan">
                {selectedLocation
                  ? `${selectedLocation.elev_min}m - ${selectedLocation.elev_max}m`
                  : 'Not loaded'}
              </span>
            </div>
            <div className="loc-meta-item">
              <span className="meta-label">Resolution / projection</span>
              <span className="meta-val highlight-emerald">
                {selectedLocation
                  ? `${selectedLocation.cell_size_m} m / ${selectedLocation.projection}`
                  : '30 m local grid'}
              </span>
            </div>
            {selectedLocation && (
              <>
                <div className="loc-meta-item">
                  <span className="meta-label">Source tiles</span>
                  <span className="meta-val">{selectedLocation.source_tiles.length} loaded tile(s)</span>
                </div>
                <div className="loc-meta-item">
                  <span className="meta-label">Crop cache</span>
                  <span className="meta-val">{selectedLocation.cache_hit ? 'Reused local crop' : 'Fetched and cached'}</span>
                </div>
              </>
            )}
          </div>

          <div className="source-attribution">
            {selectedLocation ? (
              <>
                <span>{selectedLocation.source_description}</span>
                <a href={selectedLocation.license_url} target="_blank" rel="noreferrer">
                  Copernicus data terms
                </a>
              </>
            ) : (
              <span>First fetch requires an internet connection; successful grids are cached locally.</span>
            )}
          </div>

          <button
            className="primary-action-btn"
            onClick={onProceedToAnalysis}
            disabled={!selectedLocation || loading}
          >
            <span>Proceed to 3D Terrain Analysis</span>
            <ArrowRight size={18} />
          </button>
        </div>

        {/* Global Landmark Presets */}
        <div className="presets-section">
          <div className="section-sub-title">
            <Navigation size={14} />
            <span>Location presets</span>
          </div>

          <div className="presets-grid">
            {presets.map((preset) => (
              <button
                key={preset.id}
                className={`preset-card ${
                  selectedLocation &&
                  Math.abs(selectedLocation.lat - preset.lat) < 0.0001 &&
                  Math.abs(selectedLocation.lon - preset.lon) < 0.0001
                    ? 'active'
                    : ''
                }`}
                onClick={() => onSelectPreset(preset)}
              >
                <div className="preset-name">{preset.name}</div>
                <div className="preset-details">
                  <span>{preset.region}</span>
                  <span className="preset-elev">{preset.description}</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

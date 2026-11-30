/**
 * Single-threaded browser-side terrain visualization calculations.
 * The measured C serial/OpenMP workloads are reported separately.
 */

export interface TerrainMetrics {
  maxSlope: number;
  meanSlope: number;
  hazardCells: number;
  hazardPct: number;
  calcTimeMs: number;
}

export interface ViewshedMetrics {
  visibleCells: number;
  visiblePct: number;
  calcTimeMs: number;
}

export interface FloodMetrics {
  naiveCells: number;
  connectedCells: number;
  filteredDepressions: number;
  iterations: number;
  calcTimeMs: number;
}

/**
 * Computes Lambertian Hillshade & Slope Hazard on an elevation grid.
 * Writes directly to Uint8ClampedArray for instant canvas rendering.
 */
export function computeHillshadeDirect(
  elevations: Float32Array | number[],
  rows: number,
  cols: number,
  cellsize: number,
  azimuthDeg: number,
  altitudeDeg: number,
  hazardThresholdDeg: number,
  outputRgba: Uint8ClampedArray
): TerrainMetrics {
  const t0 = performance.now();

  const zenithRad = ((90.0 - altitudeDeg) * Math.PI) / 180.0;
  const azimuthRad = (azimuthDeg * Math.PI) / 180.0;
  const cosZenith = Math.cos(zenithRad);
  const sinZenith = Math.sin(zenithRad);

  let maxSlope = 0;
  let sumSlope = 0;
  let hazardCount = 0;
  const totalCells = rows * cols;
  const rad2deg = 180.0 / Math.PI;

  for (let r = 0; r < rows; r++) {
    const rPrev = r === 0 ? 0 : r - 1;
    const rNext = r === rows - 1 ? rows - 1 : r + 1;
    const rowOffset = r * cols;
    const prevRowOffset = rPrev * cols;
    const nextRowOffset = rNext * cols;

    for (let c = 0; c < cols; c++) {
      const cPrev = c === 0 ? 0 : c - 1;
      const cNext = c === cols - 1 ? cols - 1 : c + 1;

      // 8-neighborhood elevation values
      const zNW = elevations[prevRowOffset + cPrev];
      const zN  = elevations[prevRowOffset + c];
      const zNE = elevations[prevRowOffset + cNext];
      const zW  = elevations[rowOffset + cPrev];
      const zE  = elevations[rowOffset + cNext];
      const zSW = elevations[nextRowOffset + cPrev];
      const zS  = elevations[nextRowOffset + c];
      const zSE = elevations[nextRowOffset + cNext];

      // Horn's 9-point finite difference formula
      const dzdx = ((zNE + 2 * zE + zSE) - (zNW + 2 * zW + zSW)) / (8.0 * cellsize);
      const dzdy = ((zSW + 2 * zS + zSE) - (zNW + 2 * zN + zNE)) / (8.0 * cellsize);

      const gradSq = dzdx * dzdx + dzdy * dzdy;
      const slopeRad = Math.atan(Math.sqrt(gradSq));
      const slopeDeg = slopeRad * rad2deg;

      let aspectRad = Math.atan2(dzdy, -dzdx);
      if (aspectRad < 0) aspectRad += 2 * Math.PI;

      // Lambertian Hillshade equation
      let shade = 255.0 * (cosZenith * Math.cos(slopeRad) + sinZenith * Math.sin(slopeRad) * Math.cos(azimuthRad - aspectRad));
      if (shade < 0) shade = 0;
      if (shade > 255) shade = 255;

      const idx = (rowOffset + c) * 4;

      if (slopeDeg >= hazardThresholdDeg) {
        // Red hazard mask with blended hillshade texture
        outputRgba[idx]     = 255;
        outputRgba[idx + 1] = Math.floor(shade * 0.25);
        outputRgba[idx + 2] = Math.floor(shade * 0.15);
        outputRgba[idx + 3] = 255;
        hazardCount++;
      } else {
        // Standard grayscale / subtle earthy tone
        const gray = Math.floor(shade);
        outputRgba[idx]     = gray;
        outputRgba[idx + 1] = Math.floor(gray * 0.96);
        outputRgba[idx + 2] = Math.floor(gray * 0.90);
        outputRgba[idx + 3] = 255;
      }

      if (slopeDeg > maxSlope) maxSlope = slopeDeg;
      sumSlope += slopeDeg;
    }
  }

  const tCalc = performance.now() - t0;
  return {
    maxSlope: Math.round(maxSlope * 10) / 10,
    meanSlope: Math.round((sumSlope / totalCells) * 10) / 10,
    hazardCells: hazardCount,
    hazardPct: Math.round((hazardCount / totalCells) * 1000) / 10,
    calcTimeMs: Math.round(tCalc * 100) / 100,
  };
}

/**
 * Computes fast client-side line-of-sight raymarching for viewshed analysis.
 */
export function computeViewshedDirect(
  elevations: Float32Array | number[],
  rows: number,
  cols: number,
  obsRow: number,
  obsCol: number,
  eyeHeight: number,
  maxRadius: number,
  outputRgba: Uint8ClampedArray
): ViewshedMetrics {
  const t0 = performance.now();
  const obsIndex = obsRow * cols + obsCol;
  const obsElev = elevations[obsIndex] + eyeHeight;
  const totalCells = rows * cols;
  const visibleMask = new Uint8Array(totalCells);
  visibleMask[obsIndex] = 1;

  const rMin = Math.max(0, obsRow - maxRadius);
  const rMax = Math.min(rows - 1, obsRow + maxRadius);
  const cMin = Math.max(0, obsCol - maxRadius);
  const cMax = Math.min(cols - 1, obsCol + maxRadius);

  let visibleCount = 1;

  for (let r = rMin; r <= rMax; r += 1) {
    for (let c = cMin; c <= cMax; c += 1) {
      if (r === obsRow && c === obsCol) continue;

      const dr = r - obsRow;
      const dc = c - obsCol;
      const dist = Math.hypot(dr, dc);
      if (dist > maxRadius) continue;

      const steps = Math.max(Math.abs(dr), Math.abs(dc));
      if (steps === 0) continue;

      let isVis = true;
      let maxTangent = -Infinity;

      for (let s = 1; s <= steps; s++) {
        const sampleR = Math.round(obsRow + (dr * s) / steps);
        const sampleC = Math.round(obsCol + (dc * s) / steps);
        const sampleDist = Math.hypot(sampleR - obsRow, sampleC - obsCol);
        if (sampleDist === 0) continue;

        const elev = elevations[sampleR * cols + sampleC];
        const tangent = (elev - obsElev) / sampleDist;

        if (s < steps) {
          if (tangent > maxTangent) maxTangent = tangent;
        } else {
          if (tangent < maxTangent) isVis = false;
        }
      }

      if (isVis) {
        visibleMask[r * cols + c] = 1;
        visibleCount++;
      }
    }
  }

  // Blend electric green visibility overlay on existing canvas rgba
  for (let i = 0; i < totalCells; i++) {
    const idx = i * 4;
    if (visibleMask[i] === 1) {
      outputRgba[idx]     = Math.floor(outputRgba[idx] * 0.35);
      outputRgba[idx + 1] = 245;
      outputRgba[idx + 2] = Math.floor(outputRgba[idx + 2] * 0.35 + 80);
    }
  }

  // Draw observer icon (bright red beacon with white border)
  const obsIdx = obsIndex * 4;
  outputRgba[obsIdx]     = 255;
  outputRgba[obsIdx + 1] = 40;
  outputRgba[obsIdx + 2] = 40;

  const tCalc = performance.now() - t0;
  return {
    visibleCells: visibleCount,
    visiblePct: Math.round((visibleCount / totalCells) * 1000) / 10,
    calcTimeMs: Math.round(tCalc * 100) / 100,
  };
}

/**
 * Computes fast client-side cellular automata hydrological flood inundation.
 * Differentiates connected water (blue) vs isolated sinkholes (red).
 */
export function computeFloodDirect(
  elevations: Float32Array | number[],
  rows: number,
  cols: number,
  minElev: number,
  waterDelta: number,
  seedRow: number,
  seedCol: number,
  outputRgba: Uint8ClampedArray
): FloodMetrics {
  const t0 = performance.now();
  const totalCells = rows * cols;
  const floodLevel = minElev + waterDelta;

  const naiveFlood = new Uint8Array(totalCells);
  let naiveCount = 0;

  for (let i = 0; i < totalCells; i++) {
    if (elevations[i] <= floodLevel) {
      naiveFlood[i] = 1;
      naiveCount++;
    }
  }

  // Cellular automata 8-connectivity flood filling from seed
  const seeded = new Uint8Array(totalCells);
  const queue: number[] = [];
  const seedIdx = seedRow * cols + seedCol;

  if (naiveFlood[seedIdx] === 1) {
    seeded[seedIdx] = 1;
    queue.push(seedIdx);
  }

  let head = 0;
  let iterations = 0;

  while (head < queue.length) {
    const curr = queue[head++];
    const cr = Math.floor(curr / cols);
    const cc = curr % cols;
    iterations++;

    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nr = cr + dr;
        const nc = cc + dc;
        if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) {
          const nIdx = nr * cols + nc;
          if (naiveFlood[nIdx] === 1 && seeded[nIdx] === 0) {
            seeded[nIdx] = 1;
            queue.push(nIdx);
          }
        }
      }
    }
  }

  const connectedCount = queue.length;
  const filteredDepressions = Math.max(0, naiveCount - connectedCount);

  // Render on canvas: Connected water (Deep Cyan/Blue) vs Filtered Sinkholes (Red/Orange)
  for (let i = 0; i < totalCells; i++) {
    const idx = i * 4;
    if (seeded[i] === 1) {
      // Inundated River Basin (Blue)
      outputRgba[idx]     = 10;
      outputRgba[idx + 1] = 140;
      outputRgba[idx + 2] = 255;
    } else if (naiveFlood[i] === 1) {
      // Disconnected Dry Sinkhole (Red)
      outputRgba[idx]     = 255;
      outputRgba[idx + 1] = 60;
      outputRgba[idx + 2] = 40;
    }
  }

  // Mark seed location
  const sIdx = seedIdx * 4;
  outputRgba[sIdx]     = 0;
  outputRgba[sIdx + 1] = 255;
  outputRgba[sIdx + 2] = 255;

  const tCalc = performance.now() - t0;
  return {
    naiveCells: naiveCount,
    connectedCells: connectedCount,
    filteredDepressions,
    iterations: Math.min(iterations, 250),
    calcTimeMs: Math.round(tCalc * 100) / 100,
  };
}

// Terrain-aware horizon check from a regular elevation grid (e.g. Copernicus DEM
// converted to XYZ with `gdal_translate -of XYZ`). Copernicus DEM heights are
// orthometric (EGM2008); station altitudes in MINERVA are also treated as
// heights above the geoid, so no ellipsoid conversion is applied — both sides
// of the comparison use the same vertical reference.
//
// This is a simplified line-of-sight test against the terrain profile along the
// satellite azimuth (with spherical-Earth curvature). It is not an RF
// propagation (diffraction / Fresnel-zone) analysis.

import type { GeodeticPosition } from '../../shared/domain.ts';
import { EARTH_MEAN_RADIUS_M } from '../orbital/frames.ts';

export interface ElevationGrid {
  sourceId: string;
  minLongitudeDeg: number;
  minLatitudeDeg: number;
  stepDeg: number;
  columns: number;
  rows: number;
  /** Row-major heights in metres, south to north; NaN marks no-data. */
  heightsM: Float64Array;
}

export function parseXyzGrid(text: string, sourceId: string): ElevationGrid {
  const points: Array<[number, number, number]> = [];
  for (const line of text.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 3) continue;
    const [x, y, z] = parts.map(Number);
    if (x === undefined || y === undefined || z === undefined || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    points.push([x, y, z]);
  }
  if (points.length < 4) throw new Error('XYZ grid has too few points');
  const longitudes = [...new Set(points.map((point) => point[0]))].sort((a, b) => a - b);
  const latitudes = [...new Set(points.map((point) => point[1]))].sort((a, b) => a - b);
  const first = longitudes[0];
  const second = longitudes[1];
  const minLatitudeDeg = latitudes[0];
  if (first === undefined || second === undefined || minLatitudeDeg === undefined) throw new Error('XYZ grid is degenerate');
  const stepDeg = second - first;
  const heightsM = new Float64Array(longitudes.length * latitudes.length).fill(Number.NaN);
  for (const [x, y, z] of points) {
    const column = Math.round((x - first) / stepDeg);
    const row = Math.round((y - minLatitudeDeg) / stepDeg);
    heightsM[row * longitudes.length + column] = z;
  }
  return { sourceId, minLongitudeDeg: first, minLatitudeDeg, stepDeg, columns: longitudes.length, rows: latitudes.length, heightsM };
}

export function sampleHeightM(grid: ElevationGrid, latitudeDeg: number, longitudeDeg: number): number | null {
  const column = Math.round((longitudeDeg - grid.minLongitudeDeg) / grid.stepDeg);
  const row = Math.round((latitudeDeg - grid.minLatitudeDeg) / grid.stepDeg);
  if (column < 0 || row < 0 || column >= grid.columns || row >= grid.rows) return null;
  const height = grid.heightsM[row * grid.columns + column];
  return height === undefined || Number.isNaN(height) ? null : height;
}

export type TerrainVerdict = { verdict: 'clear' | 'obstructed'; horizonElevationDeg: number } | { verdict: 'unknown'; reason: string };

/**
 * Checks whether terrain along `azimuthDeg` rises above `elevationDeg` within
 * `maxDistanceM`. Any missing sample along the profile yields "unknown".
 */
export function terrainLineOfSight(
  grid: ElevationGrid | null,
  station: GeodeticPosition,
  azimuthDeg: number,
  elevationDeg: number,
  maxDistanceM = 30_000,
  stepM = 250,
): TerrainVerdict {
  if (!grid) return { verdict: 'unknown', reason: 'No elevation dataset loaded' };
  const azimuth = (azimuthDeg * Math.PI) / 180;
  let horizonElevationDeg = -90;
  for (let distanceM = stepM; distanceM <= maxDistanceM; distanceM += stepM) {
    const angularDistance = distanceM / EARTH_MEAN_RADIUS_M;
    const lat1 = (station.latitudeDeg * Math.PI) / 180;
    const lon1 = (station.longitudeDeg * Math.PI) / 180;
    const lat2 = Math.asin(Math.sin(lat1) * Math.cos(angularDistance) + Math.cos(lat1) * Math.sin(angularDistance) * Math.cos(azimuth));
    const lon2 = lon1 + Math.atan2(Math.sin(azimuth) * Math.sin(angularDistance) * Math.cos(lat1), Math.cos(angularDistance) - Math.sin(lat1) * Math.sin(lat2));
    const terrainHeightM = sampleHeightM(grid, (lat2 * 180) / Math.PI, (lon2 * 180) / Math.PI);
    if (terrainHeightM === null) return { verdict: 'unknown', reason: `No terrain sample ${Math.round(distanceM)} m along azimuth ${azimuthDeg.toFixed(1)}°` };
    const curvatureDropM = (distanceM * distanceM) / (2 * EARTH_MEAN_RADIUS_M);
    const angleDeg = (Math.atan2(terrainHeightM - curvatureDropM - station.altitudeM, distanceM) * 180) / Math.PI;
    horizonElevationDeg = Math.max(horizonElevationDeg, angleDeg);
  }
  return { verdict: horizonElevationDeg >= elevationDeg ? 'obstructed' : 'clear', horizonElevationDeg };
}

/** Per-degree horizon mask for a station; null entries mean terrain is unknown in that direction. */
export function computeHorizonMask(grid: ElevationGrid | null, station: GeodeticPosition): Array<number | null> {
  const mask: Array<number | null> = [];
  for (let azimuthDeg = 0; azimuthDeg < 360; azimuthDeg++) {
    const result = terrainLineOfSight(grid, station, azimuthDeg, 90);
    mask.push(result.verdict === 'unknown' ? null : result.horizonElevationDeg);
  }
  return mask;
}

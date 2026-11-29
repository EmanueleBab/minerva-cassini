// Coordinate frames: WGS84 geodetic <-> ECEF, ECI -> ECEF (GMST rotation only),
// and topocentric look angles. Precession, nutation and polar motion are not
// modelled; the resulting frame error (tens of metres to ~1 km for the epochs we
// use) is far below what the comparative link model is sensitive to.

import type { GeodeticPosition } from '../../shared/domain.ts';

export type Vector3 = [number, number, number];

export const WGS84_SEMI_MAJOR_AXIS_M = 6_378_137.0;
export const WGS84_FLATTENING = 1 / 298.257223563;
const WGS84_E2 = WGS84_FLATTENING * (2 - WGS84_FLATTENING);
export const EARTH_MEAN_RADIUS_M = 6_371_008.8;
export const SPEED_OF_LIGHT_M_PER_S = 299_792_458;

const DEG = Math.PI / 180;

export function degToRad(deg: number): number {
  return deg * DEG;
}

export function radToDeg(rad: number): number {
  return rad / DEG;
}

export function geodeticToEcef(position: GeodeticPosition): Vector3 {
  const lat = position.latitudeDeg * DEG;
  const lon = position.longitudeDeg * DEG;
  const sinLat = Math.sin(lat);
  const primeVerticalRadius = WGS84_SEMI_MAJOR_AXIS_M / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
  const h = position.altitudeM;
  return [
    (primeVerticalRadius + h) * Math.cos(lat) * Math.cos(lon),
    (primeVerticalRadius + h) * Math.cos(lat) * Math.sin(lon),
    (primeVerticalRadius * (1 - WGS84_E2) + h) * sinLat,
  ];
}

/** Iterative ECEF -> geodetic conversion; converges to < 1 mm in a few iterations. */
export function ecefToGeodetic([x, y, z]: Vector3): GeodeticPosition {
  const lon = Math.atan2(y, x);
  const p = Math.hypot(x, y);
  let lat = Math.atan2(z, p * (1 - WGS84_E2));
  let h = 0;
  for (let iteration = 0; iteration < 8; iteration++) {
    const sinLat = Math.sin(lat);
    const n = WGS84_SEMI_MAJOR_AXIS_M / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
    h = p / Math.cos(lat) - n;
    lat = Math.atan2(z, p * (1 - (WGS84_E2 * n) / (n + h)));
  }
  return { latitudeDeg: lat / DEG, longitudeDeg: lon / DEG, altitudeM: h };
}

export function julianDateFromUnixMs(unixMs: number): number {
  return unixMs / 86_400_000 + 2_440_587.5;
}

/** Greenwich mean sidereal time (IAU 1982 expression), radians in [0, 2π). */
export function greenwichMeanSiderealTimeRad(unixMs: number): number {
  const julianCenturies = (julianDateFromUnixMs(unixMs) - 2_451_545.0) / 36_525;
  const gmstSeconds = 67_310.54841 + (876_600 * 3600 + 8_640_184.812866) * julianCenturies + 0.093104 * julianCenturies ** 2 - 6.2e-6 * julianCenturies ** 3;
  const gmstRad = ((gmstSeconds % 86_400) / 86_400) * 2 * Math.PI;
  return gmstRad < 0 ? gmstRad + 2 * Math.PI : gmstRad;
}

export function eciToEcef([x, y, z]: Vector3, unixMs: number): Vector3 {
  const theta = greenwichMeanSiderealTimeRad(unixMs);
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  return [c * x + s * y, -s * x + c * y, z];
}

export function subtract(a: Vector3, b: Vector3): Vector3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function norm(v: Vector3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

export function dot(a: Vector3, b: Vector3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export interface LookAngles {
  azimuthDeg: number;
  elevationDeg: number;
  rangeM: number;
}

export function lookAngles(observer: GeodeticPosition, targetEcefM: Vector3): LookAngles {
  const observerEcef = geodeticToEcef(observer);
  const [dx, dy, dz] = subtract(targetEcefM, observerEcef);
  const lat = observer.latitudeDeg * DEG;
  const lon = observer.longitudeDeg * DEG;
  const east = -Math.sin(lon) * dx + Math.cos(lon) * dy;
  const north = -Math.sin(lat) * Math.cos(lon) * dx - Math.sin(lat) * Math.sin(lon) * dy + Math.cos(lat) * dz;
  const up = Math.cos(lat) * Math.cos(lon) * dx + Math.cos(lat) * Math.sin(lon) * dy + Math.sin(lat) * dz;
  const rangeM = Math.hypot(east, north, up);
  const azimuth = Math.atan2(east, north) / DEG;
  return {
    azimuthDeg: azimuth < 0 ? azimuth + 360 : azimuth,
    elevationDeg: Math.asin(up / rangeM) / DEG,
    rangeM,
  };
}

/**
 * True when the straight segment between two points clears a sphere of
 * radius (Earth mean radius + grazingAltitudeM). Used for inter-satellite
 * Earth-obstruction checks.
 */
export function segmentClearsEarth(a: Vector3, b: Vector3, grazingAltitudeM: number): boolean {
  const d = subtract(b, a);
  const lengthSquared = dot(d, d);
  const t = lengthSquared === 0 ? 0 : Math.min(1, Math.max(0, -dot(a, d) / lengthSquared));
  const closest: Vector3 = [a[0] + t * d[0], a[1] + t * d[1], a[2] + t * d[2]];
  return norm(closest) > EARTH_MEAN_RADIUS_M + grazingAltitudeM;
}

/** Great-circle surface distance (haversine on the mean sphere). */
export function surfaceDistanceM(a: GeodeticPosition, b: GeodeticPosition): number {
  const dLat = (b.latitudeDeg - a.latitudeDeg) * DEG;
  const dLon = (b.longitudeDeg - a.longitudeDeg) * DEG;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitudeDeg * DEG) * Math.cos(b.latitudeDeg * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_MEAN_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Analytical two-body propagation with optional J2 secular perturbations for
// synthetic (configurable) orbital records. This is not SGP4: TLE/OMM records
// require an SGP4 implementation (see docs/KNOWN_LIMITATIONS.md).

import type { KeplerianElements } from '../../shared/domain.ts';
import { degToRad, eciToEcef, type Vector3 } from './frames.ts';

export const EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2 = 3.986004418e14;
const EARTH_J2 = 1.08262668e-3;
const EARTH_EQUATORIAL_RADIUS_M = 6_378_137.0;

export function solveKeplerEquation(meanAnomalyRad: number, eccentricity: number): number {
  let eccentricAnomaly = eccentricity < 0.8 ? meanAnomalyRad : Math.PI;
  for (let iteration = 0; iteration < 30; iteration++) {
    const f = eccentricAnomaly - eccentricity * Math.sin(eccentricAnomaly) - meanAnomalyRad;
    const step = f / (1 - eccentricity * Math.cos(eccentricAnomaly));
    eccentricAnomaly -= step;
    if (Math.abs(step) < 1e-13) break;
  }
  return eccentricAnomaly;
}

export function orbitalPeriodS(semiMajorAxisM: number): number {
  return 2 * Math.PI * Math.sqrt(semiMajorAxisM ** 3 / EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2);
}

interface SecularRates {
  raanRadPerS: number;
  argumentOfPerigeeRadPerS: number;
  meanAnomalyRadPerS: number;
}

function secularRates(elements: KeplerianElements): SecularRates {
  const a = elements.semiMajorAxisM;
  const e = elements.eccentricity;
  const meanMotion = Math.sqrt(EARTH_GRAVITATIONAL_PARAMETER_M3_PER_S2 / a ** 3);
  if (!elements.applyJ2) {
    return { raanRadPerS: 0, argumentOfPerigeeRadPerS: 0, meanAnomalyRadPerS: meanMotion };
  }
  const semiLatusRectum = a * (1 - e * e);
  const factor = 1.5 * EARTH_J2 * (EARTH_EQUATORIAL_RADIUS_M / semiLatusRectum) ** 2 * meanMotion;
  const cosI = Math.cos(degToRad(elements.inclinationDeg));
  return {
    raanRadPerS: -factor * cosI,
    argumentOfPerigeeRadPerS: 0.5 * factor * (5 * cosI * cosI - 1),
    meanAnomalyRadPerS: meanMotion + 0.5 * factor * Math.sqrt(1 - e * e) * (3 * cosI * cosI - 1),
  };
}

export function propagateKeplerianEci(elements: KeplerianElements, unixMs: number): Vector3 {
  const elapsedS = (unixMs - Date.parse(elements.epochIso)) / 1000;
  const rates = secularRates(elements);
  const e = elements.eccentricity;
  const raan = degToRad(elements.raanDeg) + rates.raanRadPerS * elapsedS;
  const argumentOfPerigee = degToRad(elements.argumentOfPerigeeDeg) + rates.argumentOfPerigeeRadPerS * elapsedS;
  const meanAnomaly = degToRad(elements.meanAnomalyDeg) + rates.meanAnomalyRadPerS * elapsedS;
  const eccentricAnomaly = solveKeplerEquation(meanAnomaly % (2 * Math.PI), e);
  const trueAnomaly = Math.atan2(Math.sqrt(1 - e * e) * Math.sin(eccentricAnomaly), Math.cos(eccentricAnomaly) - e);
  const radius = elements.semiMajorAxisM * (1 - e * Math.cos(eccentricAnomaly));
  const argumentOfLatitude = argumentOfPerigee + trueAnomaly;
  const inclination = degToRad(elements.inclinationDeg);

  const cosRaan = Math.cos(raan);
  const sinRaan = Math.sin(raan);
  const cosU = Math.cos(argumentOfLatitude);
  const sinU = Math.sin(argumentOfLatitude);
  const cosI = Math.cos(inclination);
  return [radius * (cosRaan * cosU - sinRaan * sinU * cosI), radius * (sinRaan * cosU + cosRaan * sinU * cosI), radius * sinU * Math.sin(inclination)];
}

export function propagateKeplerianEcef(elements: KeplerianElements, unixMs: number): Vector3 {
  return eciToEcef(propagateKeplerianEci(elements, unixMs), unixMs);
}

export interface WalkerConstellationSpec {
  idPrefix: string;
  totalSatellites: number;
  planes: number;
  phasing: number;
  altitudeM: number;
  inclinationDeg: number;
  epochIso: string;
  raanOffsetDeg: number;
}

export interface WalkerMember {
  id: string;
  plane: number;
  indexInPlane: number;
  elements: KeplerianElements;
}

/** Walker delta pattern i:T/P/F (circular orbits). */
export function walkerDeltaConstellation(spec: WalkerConstellationSpec): WalkerMember[] {
  const perPlane = spec.totalSatellites / spec.planes;
  if (!Number.isInteger(perPlane)) throw new Error('Walker pattern requires T divisible by P');
  const members: WalkerMember[] = [];
  for (let plane = 0; plane < spec.planes; plane++) {
    for (let index = 0; index < perPlane; index++) {
      const raanDeg = spec.raanOffsetDeg + (360 / spec.planes) * plane;
      const meanAnomalyDeg = (360 / perPlane) * index + ((360 * spec.phasing) / spec.totalSatellites) * plane;
      members.push({
        id: `${spec.idPrefix}-P${plane + 1}S${index + 1}`,
        plane,
        indexInPlane: index,
        elements: {
          kind: 'keplerian',
          epochIso: spec.epochIso,
          semiMajorAxisM: EARTH_EQUATORIAL_RADIUS_M + spec.altitudeM,
          eccentricity: 0,
          inclinationDeg: spec.inclinationDeg,
          raanDeg: raanDeg % 360,
          argumentOfPerigeeDeg: 0,
          meanAnomalyDeg: meanAnomalyDeg % 360,
          applyJ2: true,
        },
      });
    }
  }
  return members;
}

// Single dispatch point for orbit propagation. Each orbital record kind is
// propagated only by the algorithm it was produced for.

import type { OrbitalRecord } from '../../shared/domain.ts';
import type { Vector3 } from './frames.ts';
import { propagateGalileoAlmanacEcef } from './galileoAlmanac.ts';
import { orbitalPeriodS, propagateKeplerianEcef } from './kepler.ts';
import { propagateSgp4Ecef, sgp4PeriodS } from './sgp4.ts';

export interface PropagationResult {
  ecefM: Vector3 | null;
  error: string | null;
}

export function propagateOrbitEcef(orbit: OrbitalRecord, unixMs: number): PropagationResult {
  switch (orbit.kind) {
    case 'keplerian':
      return { ecefM: propagateKeplerianEcef(orbit, unixMs), error: null };
    case 'galileo-almanac':
      return { ecefM: propagateGalileoAlmanacEcef(orbit, unixMs), error: null };
    case 'sgp4-omm':
      return propagateSgp4Ecef(orbit, unixMs);
  }
}

export function orbitPeriodS(orbit: OrbitalRecord): number {
  switch (orbit.kind) {
    case 'keplerian':
      return orbitalPeriodS(orbit.semiMajorAxisM);
    case 'galileo-almanac':
      return orbitalPeriodS((Math.sqrt(29_600_000) + orbit.deltaSqrtSemiMajorAxisSqrtM) ** 2);
    case 'sgp4-omm':
      return sgp4PeriodS(orbit);
  }
}

export function propagationModelName(orbit: OrbitalRecord): string {
  switch (orbit.kind) {
    case 'keplerian':
      return orbit.applyJ2 ? 'Two-body + J2 secular' : 'Two-body';
    case 'galileo-almanac':
      return 'Galileo OS SIS ICD almanac';
    case 'sgp4-omm':
      return 'SGP4/SDP4 (satellite.js)';
  }
}

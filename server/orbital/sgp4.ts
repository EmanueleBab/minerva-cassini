// SGP4/SDP4 propagation of general-perturbations (GP) element sets via
// satellite.js (a port of the Vallado reference implementation). GP elements
// are mean elements fitted for SGP4 and are only meaningful with SGP4; MINERVA
// never feeds them to the Kepler or Galileo-almanac propagators (and never feeds
// almanacs to SGP4).
//
// Output frame: SGP4 produces TEME positions; satellite.js rotates them to an
// Earth-fixed frame with GMST (IAU-82), which is the same Earth-rotation-only
// approximation MINERVA uses for its other propagators (frames.ts). Polar
// motion is ignored.

import { eciToEcf, gstime, json2satrec, propagate, type OMMJsonObject, type SatRec } from 'satellite.js';
import type { Sgp4OmmElements } from '../../shared/domain.ts';
import type { Vector3 } from './frames.ts';

const satrecCache = new Map<string, SatRec>();

function cacheKey(elements: Sgp4OmmElements): string {
  return `${elements.noradCatalogNumber}|${elements.epochIso}|${elements.elementSetNumber}`;
}

/** Converts MINERVA's typed OMM record back to the CCSDS OMM JSON keys satellite.js expects. */
export function toOmmJson(elements: Sgp4OmmElements): OMMJsonObject {
  return {
    OBJECT_NAME: elements.objectName,
    OBJECT_ID: elements.objectId,
    EPOCH: elements.epochIso.replace(/Z$/, ''),
    MEAN_MOTION: elements.meanMotionRevPerDay,
    ECCENTRICITY: elements.eccentricity,
    INCLINATION: elements.inclinationDeg,
    RA_OF_ASC_NODE: elements.raanDeg,
    ARG_OF_PERICENTER: elements.argumentOfPericenterDeg,
    MEAN_ANOMALY: elements.meanAnomalyDeg,
    EPHEMERIS_TYPE: 0,
    CLASSIFICATION_TYPE: 'U',
    NORAD_CAT_ID: elements.noradCatalogNumber,
    ELEMENT_SET_NO: elements.elementSetNumber,
    REV_AT_EPOCH: elements.revolutionAtEpoch,
    BSTAR: elements.bstarPerEarthRadius,
    MEAN_MOTION_DOT: elements.meanMotionDotRevPerDay2,
    MEAN_MOTION_DDOT: elements.meanMotionDdotRevPerDay3,
  };
}

function satrecFor(elements: Sgp4OmmElements): SatRec {
  const key = cacheKey(elements);
  let satrec = satrecCache.get(key);
  if (!satrec) {
    satrec = json2satrec(toOmmJson(elements));
    satrecCache.set(key, satrec);
  }
  return satrec;
}

export interface Sgp4Result {
  ecefM: Vector3 | null;
  /** SGP4 error description when no position could be produced (decayed, invalid elements…). */
  error: string | null;
}

/** Earth-fixed position (m) at `unixMs`, or an explicit error. Never extrapolates silently past a failure. */
export function propagateSgp4Ecef(elements: Sgp4OmmElements, unixMs: number): Sgp4Result {
  const satrec = satrecFor(elements);
  const date = new Date(unixMs);
  const state = propagate(satrec, date);
  if (!state || satrec.error !== 0) return { ecefM: null, error: `SGP4 error code ${satrec.error} for NORAD ${elements.noradCatalogNumber}` };
  const ecf = eciToEcf(state.position, gstime(date));
  const position: Vector3 = [ecf.x * 1000, ecf.y * 1000, ecf.z * 1000];
  if (!position.every(Number.isFinite)) return { ecefM: null, error: `SGP4 produced a non-finite position for NORAD ${elements.noradCatalogNumber}` };
  return { ecefM: position, error: null };
}

/** Days between the element-set epoch and `unixMs` (positive = propagating forward). */
export function elementAgeDays(elements: Sgp4OmmElements, unixMs: number): number {
  return (unixMs - Date.parse(elements.epochIso)) / 86_400_000;
}

export function sgp4PeriodS(elements: Sgp4OmmElements): number {
  return 86_400 / elements.meanMotionRevPerDay;
}

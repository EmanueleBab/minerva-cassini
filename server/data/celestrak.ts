// CelesTrak general-perturbations (GP) import in CCSDS OMM JSON form
// (https://celestrak.org/NORAD/documentation/gp-data-formats.php). Records are
// validated field by field; anything that is not an SGP4 element set
// (EPHEMERIS_TYPE ≠ 0) is rejected rather than approximated.

import type { ScenarioSatellite, Sgp4OmmElements } from '../../shared/domain.ts';
import { elementAgeDays, propagateSgp4Ecef } from '../orbital/sgp4.ts';

export interface GpImport {
  fileName: string;
  elements: Sgp4OmmElements[];
  rejected: Array<{ index: number; reason: string }>;
  oldestEpochIso: string | null;
  newestEpochIso: string | null;
}

function numberField(record: Record<string, unknown>, key: string): number {
  const raw = record[key];
  const value = typeof raw === 'string' ? Number(raw) : raw;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${key} missing or not numeric`);
  return value;
}

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${key} missing`);
  return value.trim();
}

/** CelesTrak writes EPOCH without a zone designator; the OMM time system is UTC. */
function utcEpochIso(raw: string): string {
  const iso = /[zZ]|[+-]\d\d:\d\d$/.test(raw) ? raw : `${raw}Z`;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) throw new Error(`EPOCH ${raw} is not an ISO 8601 time`);
  return new Date(ms).toISOString();
}

export function parseOmmJson(text: string, fileName: string): GpImport {
  const parsed: unknown = JSON.parse(text);
  if (!Array.isArray(parsed)) throw new Error('OMM JSON must be an array of element sets');
  const elements: Sgp4OmmElements[] = [];
  const rejected: GpImport['rejected'] = [];
  parsed.forEach((entry: unknown, index) => {
    try {
      if (typeof entry !== 'object' || entry === null) throw new Error('not an object');
      const record = entry as Record<string, unknown>;
      const ephemerisType = record['EPHEMERIS_TYPE'] === undefined ? 0 : numberField(record, 'EPHEMERIS_TYPE');
      if (ephemerisType !== 0) throw new Error(`EPHEMERIS_TYPE ${ephemerisType} is not SGP4`);
      const theory = record['MEAN_ELEMENT_THEORY'];
      if (theory !== undefined && theory !== 'SGP4') throw new Error(`MEAN_ELEMENT_THEORY ${String(theory)} is not SGP4`);
      const element: Sgp4OmmElements = {
        kind: 'sgp4-omm',
        objectName: stringField(record, 'OBJECT_NAME'),
        objectId: stringField(record, 'OBJECT_ID'),
        noradCatalogNumber: numberField(record, 'NORAD_CAT_ID'),
        epochIso: utcEpochIso(stringField(record, 'EPOCH')),
        meanMotionRevPerDay: numberField(record, 'MEAN_MOTION'),
        eccentricity: numberField(record, 'ECCENTRICITY'),
        inclinationDeg: numberField(record, 'INCLINATION'),
        raanDeg: numberField(record, 'RA_OF_ASC_NODE'),
        argumentOfPericenterDeg: numberField(record, 'ARG_OF_PERICENTER'),
        meanAnomalyDeg: numberField(record, 'MEAN_ANOMALY'),
        bstarPerEarthRadius: numberField(record, 'BSTAR'),
        meanMotionDotRevPerDay2: numberField(record, 'MEAN_MOTION_DOT'),
        meanMotionDdotRevPerDay3: numberField(record, 'MEAN_MOTION_DDOT'),
        elementSetNumber: numberField(record, 'ELEMENT_SET_NO'),
        revolutionAtEpoch: record['REV_AT_EPOCH'] === undefined ? 0 : numberField(record, 'REV_AT_EPOCH'),
      };
      if (!(element.meanMotionRevPerDay > 0) || element.eccentricity < 0 || element.eccentricity >= 1) throw new Error('mean motion / eccentricity out of range');
      elements.push(element);
    } catch (error) {
      rejected.push({ index, reason: error instanceof Error ? error.message : String(error) });
    }
  });
  const epochs = elements.map((element) => element.epochIso).sort();
  return { fileName, elements, rejected, oldestEpochIso: epochs[0] ?? null, newestEpochIso: epochs.at(-1) ?? null };
}

/** Mean-motion → approximate altitude above the WGS84 equatorial radius (Kepler's third law, km). */
export function meanAltitudeKm(element: Sgp4OmmElements): number {
  const meanMotionRadPerS = (element.meanMotionRevPerDay * 2 * Math.PI) / 86_400;
  const semiMajorAxisM = Math.cbrt(3.986004418e14 / (meanMotionRadPerS * meanMotionRadPerS));
  return (semiMajorAxisM - 6_378_137) / 1000;
}

export interface GpConstellationOptions {
  /** Keep only element sets in this altitude band (operational shell), km. */
  minAltitudeKm: number;
  maxAltitudeKm: number;
  /** Reject element sets older/newer than this relative to the scenario epoch. */
  maxElementAgeDays: number;
  scenarioEpochMs: number;
}

export interface GpConstellationSelection {
  satellites: ScenarioSatellite[];
  excluded: Array<{ objectName: string; reason: string }>;
}

/**
 * Builds communication satellites from real GP geometry. The RF payload is a
 * FICTIONAL MINERVA template (operators do not publish payload parameters);
 * only the orbits are real. No inter-satellite links are assumed.
 */
export function gpCommunicationSatellites(gp: GpImport, sourceId: string, options: GpConstellationOptions): GpConstellationSelection {
  const satellites: ScenarioSatellite[] = [];
  const excluded: GpConstellationSelection['excluded'] = [];
  for (const element of gp.elements) {
    const altitudeKm = meanAltitudeKm(element);
    const ageDays = elementAgeDays(element, options.scenarioEpochMs);
    if (altitudeKm < options.minAltitudeKm || altitudeKm > options.maxAltitudeKm) {
      excluded.push({ objectName: element.objectName, reason: `mean altitude ${altitudeKm.toFixed(0)} km outside operational shell` });
      continue;
    }
    if (Math.abs(ageDays) > options.maxElementAgeDays) {
      excluded.push({ objectName: element.objectName, reason: `element set ${ageDays.toFixed(1)} days from scenario epoch` });
      continue;
    }
    if (!propagateSgp4Ecef(element, options.scenarioEpochMs).ecefM) {
      excluded.push({ objectName: element.objectName, reason: 'SGP4 cannot propagate to the scenario epoch' });
      continue;
    }
    satellites.push({
      id: `GP-${element.noradCatalogNumber}`,
      name: element.objectName,
      role: 'communication',
      orbitClass: 'LEO',
      provenance: 'Official',
      sourceId,
      enabled: true,
      orbit: element,
      bands: [
        { band: 'Ka', eirpDbw: 38, gOverTDbPerK: 4, downlinkSymbolRateBaud: 20e6 },
        { band: 'Ku', eirpDbw: 34, gOverTDbPerK: 2, downlinkSymbolRateBaud: 10e6 },
      ],
      isl: null,
    });
  }
  return { satellites, excluded };
}

// Galileo almanac parsing and propagation following the user algorithm of the
// Galileo OS SIS ICD (almanac parameters relative to nominal A and i; angles in
// semicircles). Positions are approximate (km-level) and are used only for
// expected-visibility geometry, never as precise ephemerides.

import type { GalileoAlmanacElements } from '../../shared/domain.ts';
import { solveKeplerEquation } from './kepler.ts';
import type { Vector3 } from './frames.ts';

const GALILEO_GRAVITATIONAL_PARAMETER_M3_PER_S2 = 3.986004418e14;
const EARTH_ROTATION_RATE_RAD_PER_S = 7.2921151467e-5;
const NOMINAL_SEMI_MAJOR_AXIS_M = 29_600_000;
const NOMINAL_INCLINATION_RAD = (56 * Math.PI) / 180;
const SECONDS_PER_WEEK = 604_800;
const UNIX_S_AT_GPS_EPOCH = 315_964_800;
const GST_WEEK_OFFSET_FROM_GPS = 1024;

/**
 * GPS/GST − UTC offset. 18 s has been in force since 2017-01-01; no later leap
 * second has been announced for the epochs MINERVA uses. Earlier epochs are rejected
 * rather than silently mis-converted.
 */
export function gnssMinusUtcSeconds(unixMs: number): number {
  if (unixMs < Date.parse('2017-01-01T00:00:00Z')) {
    throw new Error('Epochs before 2017-01-01 require a leap-second table that is not bundled');
  }
  return 18;
}

export interface GalileoSystemTime {
  week: number;
  secondsOfWeek: number;
}

export function unixMsToGalileoSystemTime(unixMs: number): GalileoSystemTime {
  const gstTotalS = unixMs / 1000 - UNIX_S_AT_GPS_EPOCH + gnssMinusUtcSeconds(unixMs) - GST_WEEK_OFFSET_FROM_GPS * SECONDS_PER_WEEK;
  const week = Math.floor(gstTotalS / SECONDS_PER_WEEK);
  return { week, secondsOfWeek: gstTotalS - week * SECONDS_PER_WEEK };
}

/** Time from almanac reference epoch, resolving the 2-bit WNa against the current week. */
export function timeFromAlmanacReferenceS(almanac: GalileoAlmanacElements, unixMs: number): number {
  const now = unixMsToGalileoSystemTime(unixMs);
  const referenceWeek = now.week - (((now.week % 4) - almanac.referenceWeekModulo4 + 4) % 4);
  // Choose the candidate reference week nearest to "now" (almanacs may be slightly in the future).
  let best = Number.POSITIVE_INFINITY;
  for (const candidate of [referenceWeek - 4, referenceWeek, referenceWeek + 4]) {
    const delta = (now.week - candidate) * SECONDS_PER_WEEK + now.secondsOfWeek - almanac.referenceTimeS;
    if (Math.abs(delta) < Math.abs(best)) {
      best = delta;
    }
  }
  return best;
}

export function propagateGalileoAlmanacEcef(almanac: GalileoAlmanacElements, unixMs: number): Vector3 {
  const tk = timeFromAlmanacReferenceS(almanac, unixMs);
  const sqrtA = Math.sqrt(NOMINAL_SEMI_MAJOR_AXIS_M) + almanac.deltaSqrtSemiMajorAxisSqrtM;
  const a = sqrtA * sqrtA;
  const e = almanac.eccentricity;
  const inclination = NOMINAL_INCLINATION_RAD + almanac.deltaInclinationSemicircles * Math.PI;
  const meanMotion = Math.sqrt(GALILEO_GRAVITATIONAL_PARAMETER_M3_PER_S2 / a ** 3);
  const meanAnomaly = almanac.meanAnomalySemicircles * Math.PI + meanMotion * tk;
  const eccentricAnomaly = solveKeplerEquation(meanAnomaly, e);
  const trueAnomaly = Math.atan2(Math.sqrt(1 - e * e) * Math.sin(eccentricAnomaly), Math.cos(eccentricAnomaly) - e);
  const argumentOfLatitude = trueAnomaly + almanac.argumentOfPerigeeSemicircles * Math.PI;
  const radius = a * (1 - e * Math.cos(eccentricAnomaly));
  const longitudeOfNode =
    almanac.rightAscensionSemicircles * Math.PI +
    (almanac.rateOfRightAscensionSemicirclesPerS * Math.PI - EARTH_ROTATION_RATE_RAD_PER_S) * tk -
    EARTH_ROTATION_RATE_RAD_PER_S * almanac.referenceTimeS;

  const xOrbital = radius * Math.cos(argumentOfLatitude);
  const yOrbital = radius * Math.sin(argumentOfLatitude);
  return [
    xOrbital * Math.cos(longitudeOfNode) - yOrbital * Math.cos(inclination) * Math.sin(longitudeOfNode),
    xOrbital * Math.sin(longitudeOfNode) + yOrbital * Math.cos(inclination) * Math.cos(longitudeOfNode),
    yOrbital * Math.sin(inclination),
  ];
}

function readTag(block: string, tag: string): string | null {
  const match = new RegExp(`<${tag}>\\s*([^<]+?)\\s*</${tag}>`, 'i').exec(block);
  return match?.[1] ?? null;
}

function readNumber(block: string, tag: string, svid: string): number {
  const raw = readTag(block, tag);
  if (raw === null) throw new Error(`Almanac SV ${svid}: missing <${tag}>`);
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error(`Almanac SV ${svid}: <${tag}> is not numeric (${raw})`);
  return value;
}

export interface ParsedGalileoAlmanac {
  issueDate: string | null;
  almanacs: GalileoAlmanacElements[];
}

/**
 * Parses the GSC almanac XML distribution (svAlmanac blocks). The tag mapping
 * follows the published GSC almanac XML layout; it must be re-checked against a
 * freshly downloaded file because the file could not be retrieved while this
 * importer was written (no network access).
 */
export function parseGalileoAlmanacXml(xml: string): ParsedGalileoAlmanac {
  const blocks = xml.match(/<svAlmanac>[\s\S]*?<\/svAlmanac>/gi) ?? [];
  if (blocks.length === 0) throw new Error('No <svAlmanac> records found');
  const almanacs = blocks.map((block): GalileoAlmanacElements => {
    const svid = readTag(block, 'SVID') ?? '?';
    const healthRaw = readTag(block, 'statusE1B');
    return {
      kind: 'galileo-almanac',
      svid: readNumber(block, 'SVID', svid),
      deltaSqrtSemiMajorAxisSqrtM: readNumber(block, 'aSqRoot', svid),
      eccentricity: readNumber(block, 'ecc', svid),
      deltaInclinationSemicircles: readNumber(block, 'deltai', svid),
      rightAscensionSemicircles: readNumber(block, 'omega0', svid),
      rateOfRightAscensionSemicirclesPerS: readNumber(block, 'omegaDot', svid),
      argumentOfPerigeeSemicircles: readNumber(block, 'w', svid),
      meanAnomalySemicircles: readNumber(block, 'm0', svid),
      referenceTimeS: readNumber(block, 't0a', svid),
      referenceWeekModulo4: readNumber(block, 'wna', svid) % 4,
      e1bHealthStatus: healthRaw === null ? null : Number(healthRaw),
    };
  });
  return { issueDate: readTag(xml, 'issueDate'), almanacs };
}

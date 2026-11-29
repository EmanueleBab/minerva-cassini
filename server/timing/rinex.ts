// Minimal RINEX 3.x observation reader: extracts which Galileo satellites were
// tracked at each epoch, from plain RINEX 3 or Compact RINEX 3 (Hatanaka CRX
// 3.0, the EPN distribution format). Observation values themselves are not used yet.
// Epoch times are in the file's time system (GPS or GAL, both = UTC + 18 s for
// post-2017 epochs) and are converted to UTC.

import { gunzipSync } from 'node:zlib';
import { gnssMinusUtcSeconds } from '../orbital/galileoAlmanac.ts';

export interface RinexGalileoEpoch {
  utcMs: number;
  svids: Set<number>;
}

export interface RinexGalileoObservations {
  markerName: string | null;
  timeSystem: string;
  intervalS: number | null;
  epochs: RinexGalileoEpoch[];
}

interface RinexHeaderInfo {
  markerName: string | null;
  timeSystem: string;
  intervalS: number | null;
}

function readHeader(header: string[]): RinexHeaderInfo {
  const versionLine = header.find((line) => line.slice(60).includes('RINEX VERSION / TYPE'));
  const version = versionLine ? Number(versionLine.slice(0, 9)) : Number.NaN;
  if (!(version >= 3 && version < 5)) throw new Error(`RINEX: unsupported version ${versionLine?.slice(0, 9).trim() ?? '?'}`);
  const markerLine = header.find((line) => line.slice(60).includes('MARKER NAME'));
  const firstObsLine = header.find((line) => line.slice(60).includes('TIME OF FIRST OBS'));
  const intervalLine = header.find((line) => line.slice(60).includes('INTERVAL'));
  const timeSystem = firstObsLine?.slice(48, 51).trim() || 'GPS';
  if (timeSystem !== 'GPS' && timeSystem !== 'GAL') throw new Error(`RINEX: time system ${timeSystem} not supported`);
  return { markerName: markerLine?.slice(0, 60).trim() ?? null, timeSystem, intervalS: intervalLine ? Number(intervalLine.slice(0, 10)) : null };
}

/** Epoch time of a RINEX 3 epoch line ("> yyyy mm dd hh mm ss.sssssss …"), converted to UTC ms. */
function epochUtcMs(line: string): number {
  const fields = line.slice(1, 29).trim().split(/\s+/);
  const [year, month, day, hour, minute, second] = fields.map(Number);
  if ([year, month, day, hour, minute, second].some((value) => value === undefined || !Number.isFinite(value))) {
    throw new Error(`RINEX: malformed epoch line "${line}"`);
  }
  const gnssMs = Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1, hour ?? 0, minute ?? 0, 0) + (second ?? 0) * 1000;
  return gnssMs - gnssMinusUtcSeconds(gnssMs) * 1000;
}

export function parseRinexObservations(text: string): RinexGalileoObservations {
  const lines = text.split(/\r?\n/);
  const headerEnd = lines.findIndex((line) => line.includes('END OF HEADER'));
  if (headerEnd < 0) throw new Error('RINEX: END OF HEADER not found');
  const info = readHeader(lines.slice(0, headerEnd));
  const epochs: RinexGalileoEpoch[] = [];
  let current: RinexGalileoEpoch | null = null;
  for (const line of lines.slice(headerEnd + 1)) {
    if (line.startsWith('>')) {
      current = { utcMs: epochUtcMs(line), svids: new Set() };
      epochs.push(current);
    } else if (current && line.startsWith('E')) {
      const svid = Number(line.slice(1, 3));
      if (Number.isInteger(svid)) current.svids.add(svid);
    }
  }
  return { ...info, epochs };
}

/** Applies a CRX text difference: ' ' keeps the previous character, '&' is a literal space. */
export function applyTextDifference(previous: string, difference: string): string {
  const characters = [...previous];
  for (let index = 0; index < difference.length; index++) {
    const character = difference[index] ?? ' ';
    if (character === ' ') {
      if (index >= characters.length) characters[index] = ' ';
      continue;
    }
    characters[index] = character === '&' ? ' ' : character;
  }
  return characters.join('');
}

/**
 * Compact RINEX 3.0 reader (Y. Hatanaka, "Compact RINEX format version 3.0").
 * Epoch lines are either complete ('>' in column 1: re-initialisation) or text
 * differences against the previous epoch line; the satellite list is appended
 * from column 42 and `nsat` (columns 33–35) says how much of it is current.
 * Each data epoch is followed by one receiver-clock line and one line per
 * satellite; those are skipped (their numeric differences are not needed to
 * know which satellites were tracked). Event records (flag 2–5) carry `nsat`
 * uncompressed special lines.
 */
export function parseCompactRinexObservations(text: string): RinexGalileoObservations {
  const lines = text.split(/\r?\n/);
  const first = lines[0] ?? '';
  if (!/COMPACT RINEX FORMAT/.test(first) || !first.trimStart().startsWith('3.')) throw new Error('CRX: not a Compact RINEX 3 file');
  const headerEnd = lines.findIndex((line) => line.includes('END OF HEADER'));
  if (headerEnd < 0) throw new Error('CRX: END OF HEADER not found');
  const info = readHeader(lines.slice(2, headerEnd));
  const epochs: RinexGalileoEpoch[] = [];
  let previousEpochLine = '';
  let index = headerEnd + 1;
  while (index < lines.length) {
    const raw = lines[index] ?? '';
    index++;
    if (raw === '' && index >= lines.length) break;
    const epochLine = raw.startsWith('>') ? raw : applyTextDifference(previousEpochLine, raw);
    if (!epochLine.startsWith('>')) throw new Error(`CRX: line ${index} is not an epoch record (no initialised epoch before it)`);
    previousEpochLine = epochLine;
    const flag = Number(epochLine.slice(31, 32));
    const satelliteCount = Number(epochLine.slice(32, 35));
    if (!Number.isInteger(satelliteCount) || satelliteCount < 0) throw new Error(`CRX: bad satellite count at line ${index}`);
    if (flag >= 2 && flag <= 5) {
      index += satelliteCount; // special event records, stored uncompressed
      previousEpochLine = '';
      continue;
    }
    const satelliteList = epochLine.slice(41, 41 + satelliteCount * 3);
    const svids = new Set<number>();
    for (let position = 0; position < satelliteCount; position++) {
      const token = satelliteList.slice(position * 3, position * 3 + 3);
      if (token.startsWith('E')) {
        const svid = Number(token.slice(1));
        if (Number.isInteger(svid)) svids.add(svid);
      }
    }
    epochs.push({ utcMs: epochUtcMs(epochLine), svids });
    index += 1 + satelliteCount; // receiver-clock line + one data line per satellite
  }
  return { ...info, epochs };
}

/** Reads .rnx / .crx, optionally gzip-compressed (.gz); the format is detected from the content. */
export function parseRinexFile(bytes: Buffer, fileName: string): RinexGalileoObservations {
  const text = (fileName.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString('latin1');
  return /COMPACT RINEX FORMAT/.test(text.slice(0, 200)) ? parseCompactRinexObservations(text) : parseRinexObservations(text);
}

/** Nearest recorded epoch within tolerance, or null (no recording covers this time). */
export function recordedSvidsAt(observations: RinexGalileoObservations, utcMs: number, toleranceMs: number): Set<number> | null {
  let best: RinexGalileoEpoch | null = null;
  for (const epoch of observations.epochs) {
    if (Math.abs(epoch.utcMs - utcMs) <= toleranceMs && (!best || Math.abs(epoch.utcMs - utcMs) < Math.abs(best.utcMs - utcMs))) best = epoch;
  }
  return best ? best.svids : null;
}

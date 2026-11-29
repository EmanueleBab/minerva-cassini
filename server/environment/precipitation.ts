// Precipitation inputs. ERA5 is hourly reanalysis: "tp" at valid_time T is the
// precipitation accumulated over (T − 1 h, T], in metres of water. We convert it
// to a mean rate (mm/h) for that interval and apply an explicit
// representative-rate assumption; it is never presented as a measured
// instantaneous local rain rate.

import type { EnvironmentConfig, PrecipitationSample, PrecipitationSeries } from '../../shared/domain.ts';

export interface PrecipitationLookup {
  meanRateMmPerHour: number;
  representativeRateMmPerHour: number;
  sampleTimeIso: string;
  sourceId: string;
}

/** Returns null when no sample covers the requested time (missing data is not treated as dry). */
export function lookupPrecipitation(environment: EnvironmentConfig, siteNodeId: string, unixMs: number): PrecipitationLookup | null {
  const series = environment.precipitation.find((candidate) => candidate.siteNodeId === siteNodeId);
  if (!series) return null;
  const intervalMs = series.accumulationIntervalS * 1000;
  for (const sample of series.samples) {
    const endMs = Date.parse(sample.timeIso);
    if (unixMs > endMs - intervalMs && unixMs <= endMs) {
      return {
        meanRateMmPerHour: sample.meanRateMmPerHour,
        representativeRateMmPerHour: sample.meanRateMmPerHour * environment.representativeRateFactor,
        sampleTimeIso: sample.timeIso,
        sourceId: series.sourceId,
      };
    }
  }
  return null;
}

/** Hourly ERA5 cloud water: the sample nearest in time (within 30 min) at the site. */
export function lookupCloudWater(
  environment: EnvironmentConfig,
  siteNodeId: string,
  unixMs: number,
): { liquidWaterKgPerM2: number; sampleTimeIso: string } | null {
  const series = environment.cloudLiquidWater.find((candidate) => candidate.siteNodeId === siteNodeId);
  if (!series) return null;
  let best: { liquidWaterKgPerM2: number; sampleTimeIso: string; distanceMs: number } | null = null;
  for (const sample of series.samples) {
    const distanceMs = Math.abs(Date.parse(sample.timeIso) - unixMs);
    if (distanceMs <= 1_800_000 && (!best || distanceMs < best.distanceMs))
      best = { liquidWaterKgPerM2: sample.liquidWaterKgPerM2, sampleTimeIso: sample.timeIso, distanceMs };
  }
  return best ? { liquidWaterKgPerM2: best.liquidWaterKgPerM2, sampleTimeIso: best.sampleTimeIso } : null;
}

function splitCsvLine(line: string): string[] {
  return line.split(',').map((cell) => cell.trim().replace(/^"|"$/g, ''));
}

/**
 * Parses a CDS "reanalysis-era5-single-levels-timeseries" CSV export.
 * Expected columns: a time column (valid_time or time) and tp (metres, hourly
 * accumulation). Column names are matched case-insensitively.
 */
export function parseEra5TimeseriesCsv(csv: string, siteNodeId: string, sourceId: string): PrecipitationSeries {
  const lines = csv.split(/\r?\n/).filter((line) => line.trim() !== '' && !line.startsWith('#'));
  const headerLine = lines[0];
  if (headerLine === undefined) throw new Error('ERA5 CSV is empty');
  const header = splitCsvLine(headerLine).map((name) => name.toLowerCase());
  const timeColumn = header.findIndex((name) => name === 'valid_time' || name === 'time');
  const precipitationColumn = header.indexOf('tp');
  if (timeColumn < 0 || precipitationColumn < 0) {
    throw new Error(`ERA5 CSV must contain valid_time/time and tp columns (found: ${header.join(', ')})`);
  }
  const samples: PrecipitationSample[] = [];
  for (const line of lines.slice(1)) {
    const cells = splitCsvLine(line);
    const timeRaw = cells[timeColumn];
    const precipitationRaw = cells[precipitationColumn];
    if (timeRaw === undefined || precipitationRaw === undefined || precipitationRaw === '') continue;
    const timeMs = Date.parse(timeRaw.endsWith('Z') || timeRaw.includes('+') ? timeRaw : `${timeRaw.replace(' ', 'T')}Z`);
    const accumulatedMetres = Number(precipitationRaw);
    if (!Number.isFinite(timeMs) || !Number.isFinite(accumulatedMetres)) {
      throw new Error(`ERA5 CSV: unparseable row "${line}"`);
    }
    samples.push({ timeIso: new Date(timeMs).toISOString(), meanRateMmPerHour: Math.max(0, accumulatedMetres * 1000) });
  }
  if (samples.length === 0) throw new Error('ERA5 CSV contained no samples');
  return { siteNodeId, sourceId, provenance: 'Official', accumulationIntervalS: 3600, samples };
}

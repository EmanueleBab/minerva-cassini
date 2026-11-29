// European space dataset registry. Every dataset is optional and loaded from
// ./data at start-up; a missing dataset is reported as Missing and the models
// that consume it report Unknown rather than substituting invented values.
// Nothing in this module downloads data (see scripts/fetch-data.ts and
// scripts/prepare-data.md).

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { PrecipitationSeries } from '../../shared/domain.ts';
import { parseEra5TimeseriesCsv } from '../environment/precipitation.ts';
import { parseGrib1, type Grib1Message } from '../environment/grib1.ts';
import { parseEra5SurfaceCsv, type SurfaceSample } from '../environment/scintillation.ts';
import { parseXyzGrid, type ElevationGrid } from '../environment/terrain.ts';
import { parseGalileoAlmanacXml, type ParsedGalileoAlmanac } from '../orbital/galileoAlmanac.ts';
import { parseRinexFile, type RinexGalileoObservations } from '../timing/rinex.ts';
import { parseOmmJson, type GpImport } from './celestrak.ts';
import { naguUnavailabilityWindows, parseNaguText, type NaguNotice, type UnavailabilityWindow } from './nagu.ts';

export type { NaguNotice } from './nagu.ts';

export type DatasetStatus = 'Imported' | 'Missing' | 'Failed' | 'Unsupported';

export interface DatasetDescriptor {
  id: string;
  sourceName: string;
  url: string;
  datasetIdentifier: string;
  expectedPath: string;
  status: DatasetStatus;
  statusDetail: string;
  retrievalDate: string | null;
  observationEpoch: string | null;
  importedRecords: number;
  fieldsConsumed: string[];
  units: string;
  consumingModel: string;
  simulationStateAffected: string;
  decisionAffected: string;
  outcomeAffected: string;
  automatedTest: string;
  limitations: string[];
  /** From the `<file>.meta.json` sidecar written at acquisition time. */
  sourceUrl?: string;
  sha256?: string;
  licence?: string;
}

export interface GalileoStatusEntry {
  svid: number;
  status: string;
  /** GSAT designation (used to resolve NAGUs that name satellites without an SVID). */
  satelliteName?: string;
}

export interface GalileoStatusDataset {
  retrievedIso: string;
  entries: GalileoStatusEntry[];
}

export interface CatalogueIntegrityDataset {
  fileName: string;
  bytes: Buffer;
  publishedSha256: string;
  calculatedSha256: string;
  matches: boolean;
}

export interface LoadedDatasets {
  dataDirectory: string;
  galileoAlmanac: ParsedGalileoAlmanac | null;
  galileoStatus: GalileoStatusDataset | null;
  nagu: NaguNotice[] | null;
  /** Per-satellite unavailability resolved from the NAGU notices (empty when none loaded). */
  naguWindows: UnavailabilityWindow[];
  receiverObservations: RinexGalileoObservations | null;
  /** CelesTrak GP element sets (SGP4), if imported. */
  gp: GpImport | null;
  precipitationBySite: Map<string, PrecipitationSeries>;
  /** ERA5 GRIB messages (tclw, 2t) around each radio site; the scenario picks the nearest grid point. */
  cloudGribBySite: Map<string, Grib1Message[]>;
  /** ERA5 2 m temperature + dewpoint per radio site (P.453 N_wet → P.618 scintillation). */
  surfaceBySite: Map<string, SurfaceSample[]>;
  elevationBySite: Map<string, ElevationGrid>;
  catalogue: CatalogueIntegrityDataset | null;
  descriptors: DatasetDescriptor[];
}

interface SidecarMetadata {
  retrievedIso?: string;
  datasetIdentifier?: string;
  sourceUrl?: string;
  sha256?: string;
  licence?: string;
}

function readSidecar(path: string): SidecarMetadata {
  const sidecar = `${path}.meta.json`;
  if (!existsSync(sidecar)) return {};
  const parsed: unknown = JSON.parse(readFileSync(sidecar, 'utf8'));
  if (typeof parsed !== 'object' || parsed === null) return {};
  const record = parsed as Record<string, unknown>;
  const result: SidecarMetadata = {};
  for (const key of ['retrievedIso', 'datasetIdentifier', 'sourceUrl', 'sha256', 'licence'] as const) {
    const value = record[key];
    if (typeof value === 'string') result[key] = value;
  }
  return result;
}

function retrievalDate(path: string): string {
  return readSidecar(path).retrievedIso ?? `${statSync(path).mtime.toISOString()} (file modification time)`;
}

/** First file in `directory` whose name matches `pattern`, or null. */
function findFile(directory: string, pattern: RegExp): string | null {
  if (!existsSync(directory)) return null;
  const name = readdirSync(directory)
    .filter((candidate) => pattern.test(candidate) && !candidate.endsWith('.meta.json'))
    .sort()[0];
  return name ? join(directory, name) : null;
}

type Loader<T> = (path: string) => { value: T; records: number; epoch: string | null; detail?: string };

type DescriptorBase = Omit<DatasetDescriptor, 'status' | 'statusDetail' | 'retrievalDate' | 'observationEpoch' | 'importedRecords'>;

function load<T>(path: string, loader: Loader<T>, base: DescriptorBase): { value: T | null; descriptor: DatasetDescriptor } {
  if (!existsSync(path)) {
    return { value: null, descriptor: { ...base, status: 'Missing', statusDetail: `Not present at ${base.expectedPath}`, retrievalDate: null, observationEpoch: null, importedRecords: 0 } };
  }
  try {
    const { value, records, epoch, detail } = loader(path);
    const sidecar = readSidecar(path);
    const descriptor: DatasetDescriptor = {
      ...base,
      datasetIdentifier: sidecar.datasetIdentifier ?? base.datasetIdentifier,
      status: 'Imported',
      statusDetail: detail ?? `Parsed ${records} records from ${basename(path)}`,
      retrievalDate: retrievalDate(path),
      observationEpoch: epoch,
      importedRecords: records,
    };
    if (sidecar.sourceUrl) descriptor.sourceUrl = sidecar.sourceUrl;
    if (sidecar.sha256) descriptor.sha256 = sidecar.sha256;
    if (sidecar.licence) descriptor.licence = sidecar.licence;
    return { value, descriptor };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { value: null, descriptor: { ...base, status: 'Failed', statusDetail: detail, retrievalDate: null, observationEpoch: null, importedRecords: 0 } };
  }
}

function parseJsonArray(path: string): unknown[] {
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(parsed)) throw new Error('Expected a JSON array');
  return parsed;
}

function field(record: unknown, name: string): unknown {
  return typeof record === 'object' && record !== null ? (record as Record<string, unknown>)[name] : undefined;
}

/** Legacy hand-transcribed NAGU JSON ([{noticeId,type,svid,startIso,endIso,text}]). */
function parseLegacyNaguJson(path: string): NaguNotice[] {
  return parseJsonArray(path).map((entry): NaguNotice => {
    const noticeId = field(entry, 'noticeId');
    const type = field(entry, 'type');
    const svid = field(entry, 'svid');
    const startIso = field(entry, 'startIso');
    const endIso = field(entry, 'endIso');
    const text = field(entry, 'text');
    if (typeof noticeId !== 'string' || typeof type !== 'string' || typeof svid !== 'number' || typeof startIso !== 'string') {
      throw new Error('NAGU entries need noticeId, type, svid, startIso');
    }
    const unavailable = /UNAVAIL|UNUSABLE|DECOM|UNUFN|OUTAGE|MANV|SHTRCVR/i.test(type);
    return {
      noticeId,
      type,
      subject: '',
      svids: [svid],
      satellites: [],
      startIso: new Date(startIso).toISOString(),
      endIso: typeof endIso === 'string' ? new Date(endIso).toISOString() : null,
      referencedTo: [],
      generatedIso: null,
      text: typeof text === 'string' ? text : '',
      effect: unavailable ? 'unavailable' : /USAB/i.test(type) ? 'usable' : 'informational',
      unresolved: [],
    };
  });
}

export function loadDatasets(dataDirectory: string, siteNodeIds: string[]): LoadedDatasets {
  const descriptors: DatasetDescriptor[] = [];

  const almanac = load(join(dataDirectory, 'galileo/almanac.xml'), (path) => {
    const parsed = parseGalileoAlmanacXml(readFileSync(path, 'utf8'));
    return { value: parsed, records: parsed.almanacs.length, epoch: parsed.issueDate };
  }, {
    id: 'galileo-almanac',
    sourceName: 'European GNSS Service Centre — Galileo Almanac',
    url: 'https://www.gsc-europa.eu/gsc-products/almanac',
    datasetIdentifier: 'GSC almanac XML',
    expectedPath: 'data/galileo/almanac.xml',
    fieldsConsumed: ['SVID', 'aSqRoot', 'ecc', 'deltai', 'omega0', 'omegaDot', 'w', 'm0', 't0a', 'wna', 'statusE1B'],
    units: 'Δ√A in √m; angles in semicircles; Ω̇ in semicircles/s; t0a in s of GST week',
    consumingModel: 'Galileo OS SIS ICD almanac propagation (server/orbital/galileoAlmanac.ts)',
    simulationStateAffected: 'Navigation satellite positions; expected Galileo visibility at timing receivers',
    decisionAffected: 'GNSS timing reference availability → reference selection / holdover',
    outcomeAffected: 'Timing uncertainty; timing-dependent service eligibility',
    automatedTest: 'tests/realData.test.ts › GSC almanac',
    limitations: ['Almanac positions are approximate (km level), not precise ephemerides'],
  });
  descriptors.push(almanac.descriptor);

  const status = load(join(dataDirectory, 'galileo/constellation-status.json'), (path) => {
    const entries = parseJsonArray(path).map((entry): GalileoStatusEntry => {
      const svid = field(entry, 'svid');
      const statusText = field(entry, 'status');
      const satelliteName = field(entry, 'satelliteName');
      if (typeof svid !== 'number' || typeof statusText !== 'string') throw new Error('Each entry needs numeric svid and string status');
      return typeof satelliteName === 'string' ? { svid, status: statusText, satelliteName } : { svid, status: statusText };
    });
    const retrievedIso = readSidecar(path).retrievedIso;
    if (!retrievedIso) throw new Error('constellation-status.json.meta.json must provide retrievedIso (status is time-specific)');
    return { value: { retrievedIso, entries }, records: entries.length, epoch: retrievedIso };
  }, {
    id: 'galileo-status',
    sourceName: 'GSC — Galileo constellation information',
    url: 'https://www.gsc-europa.eu/system-service-status/constellation-information',
    datasetIdentifier: 'Constellation status table (imported from the GSC page by scripts/fetch-data.ts)',
    expectedPath: 'data/galileo/constellation-status.json',
    fieldsConsumed: ['svid', 'satelliteName', 'status'],
    units: 'categorical',
    consumingModel: 'Galileo reception eligibility (server/timing/galileoReception.ts)',
    simulationStateAffected: 'Eligible Galileo satellites',
    decisionAffected: 'Whether a visible satellite may contribute to GNSS timing',
    outcomeAffected: 'GNSS reference availability; requiredOfficialSatelliteStatus requirement',
    automatedTest: 'tests/engine.test.ts › official status affects eligibility; tests/realData.test.ts › GSC status',
    limitations: ['Status at retrieval time only; applied to scenario epochs within 7 days of retrieval, otherwise treated as missing'],
  });
  descriptors.push(status.descriptor);

  const svidByName = new Map<string, number>();
  for (const entry of status.value?.entries ?? []) if (entry.satelliteName) svidByName.set(entry.satelliteName.toUpperCase(), entry.svid);

  const naguDirectory = join(dataDirectory, 'galileo/nagu');
  const legacyNagu = join(dataDirectory, 'galileo/nagu.json');
  const naguPath = existsSync(naguDirectory) ? naguDirectory : legacyNagu;
  const nagu = load(naguPath, (path) => {
    if (path === naguDirectory) {
      const files = readdirSync(path).filter((name) => /\.txt$/i.test(name)).sort();
      const notices = files.map((name) => parseNaguText(readFileSync(join(path, name), 'latin1'), svidByName));
      const unresolved = notices.flatMap((notice) => notice.unresolved.map((name) => `${notice.noticeId}:${name}`));
      return {
        value: notices,
        records: notices.length,
        epoch: notices.map((notice) => notice.startIso).filter((iso): iso is string => iso !== null).sort().at(-1) ?? null,
        detail: `Parsed ${notices.length} official NAGU text files${unresolved.length ? `; unresolved satellites: ${unresolved.join(', ')}` : ''}`,
      };
    }
    const notices = parseLegacyNaguJson(path);
    return { value: notices, records: notices.length, epoch: notices[0]?.startIso ?? null };
  }, {
    id: 'galileo-nagu',
    sourceName: 'GSC — Notice Advisory to Galileo Users',
    url: 'https://www.gsc-europa.eu/system-service-status/nagu-information',
    datasetIdentifier: 'Official NAGU text files (NOTICE_ADVISORY_TO_GALILEO_USERS_NAGU_<n>.txt)',
    expectedPath: 'data/galileo/nagu/*.txt (or legacy data/galileo/nagu.json)',
    fieldsConsumed: ['NAGU TYPE', 'NAGU NUMBER', 'NAGU REFERENCED TO', 'START/END DATE EVENT (UTC)', 'SATELLITE AFFECTED', 'SPACE VEHICLE ID'],
    units: 'UTC minutes',
    consumingModel: 'NAGU unavailability windows (server/data/nagu.ts) in Galileo eligibility',
    simulationStateAffected: 'Eligible Galileo satellites during notice intervals',
    decisionAffected: 'GNSS reference availability',
    outcomeAffected: 'Timing uncertainty; anomaly classification (documented disruption vs unexpected)',
    automatedTest: 'tests/realData.test.ts › NAGU; tests/engine.test.ts › NAGU interval removes satellite',
    limitations: ['NAGU notices are documented service events, never evidence of malicious activity', 'OSNMA/HAS/timing-service notices are recorded but do not change Open Service eligibility'],
  });
  descriptors.push(nagu.descriptor);

  const receiverDirectory = join(dataDirectory, 'receiver');
  const rinexPath = findFile(receiverDirectory, /^TORI00ITA.*\.(rnx|crx)(\.gz)?$/i) ?? join(receiverDirectory, 'TORI00ITA.rnx');
  const rinex = load(rinexPath, (path) => {
    const observations = parseRinexFile(readFileSync(path), path);
    const firstEpoch = observations.epochs[0];
    const lastEpoch = observations.epochs.at(-1);
    return {
      value: observations,
      records: observations.epochs.length,
      epoch: firstEpoch ? new Date(firstEpoch.utcMs).toISOString() : null,
      detail: `Parsed ${observations.epochs.length} epochs (${firstEpoch ? new Date(firstEpoch.utcMs).toISOString() : '?'} → ${lastEpoch ? new Date(lastEpoch.utcMs).toISOString() : '?'} UTC) from ${basename(path)}`,
    };
  }, {
    id: 'epn-tori',
    sourceName: 'EUREF Permanent Network — TORI00ITA (Turin) observations',
    url: 'https://epncb.oma.be/_networkdata/siteinfo4onestation.php?station=TORI00ITA',
    datasetIdentifier: 'TORI00ITA RINEX 3 observation file (plain or Hatanaka-compressed)',
    expectedPath: 'data/receiver/TORI00ITA*.{rnx,crx}[.gz]',
    fieldsConsumed: ['epoch time', 'epoch flag', 'Galileo satellite identifiers per epoch'],
    units: 'GPS/GAL time system converted to UTC',
    consumingModel: 'Recorded observation provider (server/timing/rinex.ts)',
    simulationStateAffected: 'Observed Galileo satellites at the timing receiver',
    decisionAffected: 'GNSS reference availability; anomaly classification',
    outcomeAffected: 'Timing mode and uncertainty',
    automatedTest: 'tests/realData.test.ts › TORI00ITA CRX',
    limitations: ['Only used when the scenario epoch falls within the recording (±30 s)', 'Signal strengths and observables not yet used', 'The station is a geodetic reference receiver, used here as a stand-in for the fictional timing receiver site'],
  });
  descriptors.push(rinex.descriptor);

  const orbitalDirectory = join(dataDirectory, 'orbital');
  const gpPath = findFile(orbitalDirectory, /\.json$/i) ?? join(orbitalDirectory, 'celestrak-gp.json');
  const gp = load(gpPath, (path) => {
    const parsed = parseOmmJson(readFileSync(path, 'utf8'), basename(path));
    if (parsed.elements.length === 0) throw new Error(`No usable SGP4 element sets (${parsed.rejected.length} rejected)`);
    return {
      value: parsed,
      records: parsed.elements.length,
      epoch: parsed.newestEpochIso,
      detail: `Parsed ${parsed.elements.length} OMM element sets (${parsed.rejected.length} rejected), epochs ${parsed.oldestEpochIso ?? '?'} → ${parsed.newestEpochIso ?? '?'}`,
    };
  }, {
    id: 'celestrak-gp',
    sourceName: 'CelesTrak GP element sets (CCSDS OMM JSON)',
    url: 'https://celestrak.org/NORAD/elements/',
    datasetIdentifier: 'GP elements',
    expectedPath: 'data/orbital/<group>.json',
    fieldsConsumed: ['OBJECT_NAME', 'OBJECT_ID', 'NORAD_CAT_ID', 'EPOCH', 'MEAN_MOTION', 'ECCENTRICITY', 'INCLINATION', 'RA_OF_ASC_NODE', 'ARG_OF_PERICENTER', 'MEAN_ANOMALY', 'BSTAR', 'MEAN_MOTION_DOT', 'MEAN_MOTION_DDOT', 'ELEMENT_SET_NO', 'REV_AT_EPOCH'],
    units: 'degrees; rev/day; B* in 1/Earth radii; UTC epoch',
    consumingModel: 'SGP4/SDP4 (satellite.js, server/orbital/sgp4.ts)',
    simulationStateAffected: 'Communication satellite geometry in the "real LEO geometry" configuration',
    decisionAffected: 'Link eligibility, antenna assignment, handover and routing',
    outcomeAffected: 'All communication outcomes of that configuration',
    automatedTest: 'tests/sgp4.test.ts; tests/realData.test.ts › CelesTrak OMM',
    limitations: ['Only orbits are real: RF payload parameters are a fictional template (operators do not publish them)', 'No inter-satellite links assumed for imported satellites', 'SGP4 accuracy degrades with element age (km-level after a few days)'],
  });
  descriptors.push(gp.descriptor);

  const precipitationBySite = new Map<string, PrecipitationSeries>();
  const cloudGribBySite = new Map<string, Grib1Message[]>();
  const surfaceBySite = new Map<string, SurfaceSample[]>();
  const elevationBySite = new Map<string, ElevationGrid>();
  for (const siteNodeId of siteNodeIds) {
    const cloud = load(
      join(dataDirectory, `copernicus/era5-cloud-${siteNodeId}.grib`),
      (path) => {
        const messages = parseGrib1(readFileSync(path)).filter((message) => message.parameter === 78 || message.parameter === 167);
        const cloudMessages = messages.filter((message) => message.parameter === 78);
        if (cloudMessages.length === 0) throw new Error('no total_column_cloud_liquid_water (param 78) messages');
        const first = cloudMessages[0];
        return {
          value: messages,
          records: cloudMessages.length,
          epoch: first ? new Date(first.timeMs).toISOString() : null,
          detail: `${cloudMessages.length} hourly tclw fields on a ${first?.ni ?? 0}×${first?.nj ?? 0} 0.25° grid`,
        };
      },
      {
        id: `copernicus-era5-cloud-${siteNodeId}`,
        sourceName: `Copernicus C3S ERA5 single levels — cloud liquid water (${siteNodeId})`,
        url: 'https://cds.climate.copernicus.eu/datasets/reanalysis-era5-single-levels',
        datasetIdentifier: 'reanalysis-era5-single-levels (GRIB edition 1)',
        expectedPath: `data/copernicus/era5-cloud-${siteNodeId}.grib`,
        fieldsConsumed: ['total_column_cloud_liquid_water (tclw, param 78)', '2m_temperature (2t, param 167; decoder cross-check only)'],
        units: 'tclw: kg/m²; 2t: K',
        consumingModel: 'ITU-R P.840 cloud attenuation (server/environment/cloudAttenuation.ts)',
        simulationStateAffected: `Cloud attenuation on ground-satellite links at ${siteNodeId}`,
        decisionAffected: 'MODCOD selection, link eligibility',
        outcomeAffected: 'Capacity, delivery delay, availability',
        automatedTest: 'tests/cloud.test.ts (GRIB decoder cross-checked against the ERA5 time-series CSV; P.840)',
        limitations: [
          'Nearest 0.25° grid point, hourly instantaneous value (no interpolation)',
          'P.840 at 273.15 K; no gaseous (P.676) or scintillation attenuation',
          'Requires a Copernicus CDS account (npm run fetch-era5-cloud)',
        ],
      },
    );
    descriptors.push(cloud.descriptor);
    if (cloud.value) cloudGribBySite.set(siteNodeId, cloud.value);

    const surface = load(
      join(dataDirectory, `copernicus/era5-surface-${siteNodeId}.csv`),
      (path) => {
        const samples = parseEra5SurfaceCsv(readFileSync(path, 'utf8'));
        if (samples.length === 0) throw new Error('no samples');
        return { value: samples, records: samples.length, epoch: samples[0]?.timeIso ?? null };
      },
      {
        id: `copernicus-era5-surface-${siteNodeId}`,
        sourceName: `Copernicus C3S ERA5 time series — 2 m temperature and dewpoint (${siteNodeId})`,
        url: 'https://cds.climate.copernicus.eu/datasets/reanalysis-era5-single-levels-timeseries',
        datasetIdentifier: 'reanalysis-era5-single-levels-timeseries',
        expectedPath: `data/copernicus/era5-surface-${siteNodeId}.csv`,
        fieldsConsumed: ['valid_time', 't2m', 'd2m'],
        units: 'K',
        consumingModel: 'ITU-R P.453 N_wet → ITU-R P.618 § 2.4.1 scintillation (server/environment/scintillation.ts)',
        simulationStateAffected: `Scintillation fade margin on ground-satellite links at ${siteNodeId}`,
        decisionAffected: 'MODCOD selection, link eligibility',
        outcomeAffected: 'Capacity, delivery delay, availability',
        automatedTest: 'tests/scintillation.test.ts',
        limitations: [
          'Mean over the fetched window instead of the monthly mean P.618 asks for',
          'Statistical fade exceeded 1 % of the time applied as a margin, not an instantaneous fluctuation',
        ],
      },
    );
    descriptors.push(surface.descriptor);
    if (surface.value) surfaceBySite.set(siteNodeId, surface.value);

    const era5 = load(join(dataDirectory, `copernicus/era5-${siteNodeId}.csv`), (path) => {
      const series = parseEra5TimeseriesCsv(readFileSync(path, 'utf8'), siteNodeId, `copernicus-era5-${siteNodeId}`);
      return { value: series, records: series.samples.length, epoch: series.samples[0]?.timeIso ?? null };
    }, {
      id: `copernicus-era5-${siteNodeId}`,
      sourceName: `Copernicus C3S ERA5 single-levels time series (${siteNodeId})`,
      url: 'https://cds.climate.copernicus.eu/datasets/reanalysis-era5-single-levels-timeseries',
      datasetIdentifier: 'reanalysis-era5-single-levels-timeseries',
      expectedPath: `data/copernicus/era5-${siteNodeId}.csv`,
      fieldsConsumed: ['valid_time', 'tp'],
      units: 'tp: metres of water accumulated over the preceding hour',
      consumingModel: 'ITU-R P.838-3 specific attenuation + P.618 slant path (server/environment/rainAttenuation.ts)',
      simulationStateAffected: `Rain attenuation on ground-satellite links at ${siteNodeId}`,
      decisionAffected: 'MODCOD selection, link eligibility, band selection, routing',
      outcomeAffected: 'Capacity, delivery delay, availability',
      automatedTest: 'tests/datasets.test.ts › ERA5 parsing; tests/engine.test.ts › environment changes link model',
      limitations: ['Hourly mean rate with representative-rate factor, not an instantaneous rain rate', 'Nearest ERA5 grid point; no spatial interpolation', 'Requires a Copernicus CDS account (not available in this build)'],
    });
    descriptors.push(era5.descriptor);
    if (era5.value) precipitationBySite.set(siteNodeId, era5.value);

    const dem = load(join(dataDirectory, `copernicus/dem-${siteNodeId}.xyz`), (path) => {
      const grid = parseXyzGrid(readFileSync(path, 'utf8'), `copernicus-dem-${siteNodeId}`);
      return { value: grid, records: grid.columns * grid.rows, epoch: null, detail: `Parsed ${grid.columns}×${grid.rows} grid, step ${(grid.stepDeg * 3600).toFixed(1)}″` };
    }, {
      id: `copernicus-dem-${siteNodeId}`,
      sourceName: `Copernicus DEM GLO-30 (${siteNodeId} surroundings)`,
      url: 'https://registry.opendata.aws/copernicus-dem/',
      datasetIdentifier: 'Copernicus DEM GLO-30 DGED COG tiles (resampled to XYZ)',
      expectedPath: `data/copernicus/dem-${siteNodeId}.xyz`,
      fieldsConsumed: ['longitude', 'latitude', 'height'],
      units: 'degrees; metres above EGM2008 geoid',
      consumingModel: 'Terrain horizon mask (server/environment/terrain.ts)',
      simulationStateAffected: `Terrain obstruction of ground-satellite links at ${siteNodeId}`,
      decisionAffected: 'Link eligibility',
      outcomeAffected: 'Availability; requiredTerrainEvidence requirement',
      automatedTest: 'tests/models.test.ts › terrain obstruction and unknown terrain; tests/realData.test.ts › DEM',
      limitations: ['Simplified line of sight, not diffraction analysis', 'Missing terrain yields Unknown, never assumed clear', 'Resampled from 1″ to 3″ by block maximum (conservative for obstruction)'],
    });
    descriptors.push(dem.descriptor);
    if (dem.value) elevationBySite.set(siteNodeId, dem.value);
  }

  const catalogueDirectory = join(dataDirectory, 'copernicus/catalogue');
  const catalogueFile = existsSync(catalogueDirectory) ? readdirSync(catalogueDirectory).find((name) => !name.endsWith('.sha256') && !name.endsWith('.meta.json')) : undefined;
  const catalogue = load(catalogueFile ? join(catalogueDirectory, catalogueFile) : join(catalogueDirectory, '<file>'), (path) => {
    const bytes = readFileSync(path);
    const shaPath = `${path}.sha256`;
    if (!existsSync(shaPath)) throw new Error('Published SHA-256 reference (<file>.sha256) is missing');
    const publishedSha256 = readFileSync(shaPath, 'utf8').trim().split(/\s+/)[0]?.toLowerCase() ?? '';
    const calculatedSha256 = createHash('sha256').update(bytes).digest('hex');
    const rows = bytes.toString('utf8').split('\n').filter((line) => line.trim() !== '').length - 1;
    const contentDate = /_(\d{4})(\d{2})(\d{2})_COPERNICUS/.exec(catalogueFile ?? '');
    return {
      value: { fileName: catalogueFile ?? '', bytes, publishedSha256, calculatedSha256, matches: publishedSha256 === calculatedSha256 },
      records: Math.max(0, rows),
      epoch: contentDate ? `${contentDate[1]}-${contentDate[2]}-${contentDate[3]}T00:00:00.000Z` : null,
    };
  }, {
    id: 'copernicus-catalogue',
    sourceName: 'Copernicus Data Space Ecosystem — CSV Catalogue API',
    url: 'https://documentation.dataspace.copernicus.eu/APIs/CSVCatalogueAPI.html',
    datasetIdentifier: 'CSV Catalogue API /Csvs file with published sha256_hash (npm run fetch-catalogue)',
    expectedPath: 'data/copernicus/catalogue/<file> + <file>.sha256',
    fieldsConsumed: ['file bytes', 'sha256_hash'],
    units: 'bytes; hex digest',
    consumingModel: 'SHA-256 at ingestion; chunked protected transfer and destination reassembly (server/simulation/fileTransfer.ts)',
    simulationStateAffected: 'Payload bytes of the Copernicus catalogue transfer service (SVC-BULK)',
    decisionAffected: 'Ingestion acceptance; destination integrity verdict',
    outcomeAffected: 'SVC-BULK file-integrity requirement; transmitted bytes, delay and capacity use',
    automatedTest: 'tests/fileTransfer.test.ts; tests/datasets.test.ts › catalogue checksum',
    limitations: ['A catalogue checksum verifies the catalogue file only, not individual imagery products'],
  });
  descriptors.push(catalogue.descriptor);

  return {
    dataDirectory,
    galileoAlmanac: almanac.value,
    galileoStatus: status.value,
    nagu: nagu.value,
    naguWindows: nagu.value ? naguUnavailabilityWindows(nagu.value) : [],
    receiverObservations: rinex.value,
    gp: gp.value,
    precipitationBySite,
    cloudGribBySite,
    surfaceBySite,
    elevationBySite,
    catalogue: catalogue.value,
    descriptors,
  };
}

export function emptyDatasets(): LoadedDatasets {
  return {
    dataDirectory: '',
    galileoAlmanac: null,
    galileoStatus: null,
    nagu: null,
    naguWindows: [],
    receiverObservations: null,
    gp: null,
    precipitationBySite: new Map(),
    cloudGribBySite: new Map(),
    surfaceBySite: new Map(),
    elevationBySite: new Map(),
    catalogue: null,
    descriptors: [],
  };
}

const STATUS_VALIDITY_MS = 7 * 86_400_000;

/** Official health at a time: status (if contemporaneous) minus NAGU unavailability windows. null = no usable evidence. */
export function officialGalileoHealthAt(datasets: LoadedDatasets, unixMs: number): Map<number, boolean> | null {
  const status = datasets.galileoStatus;
  if (!status || Math.abs(Date.parse(status.retrievedIso) - unixMs) > STATUS_VALIDITY_MS) return null;
  const retrievedMs = Date.parse(status.retrievedIso);
  const health = new Map<number, boolean>();
  for (const entry of status.entries) health.set(entry.svid, /^usable$/i.test(entry.status.trim()));
  // The table is a snapshot at retrieval. An outage documented by a NAGU that was
  // ongoing at retrieval but began after `unixMs` did not yet apply at `unixMs`.
  for (const window of datasets.naguWindows) {
    if (retrievedMs >= window.startMs && retrievedMs <= window.endMs && unixMs < window.startMs) health.set(window.svid, true);
  }
  for (const window of datasets.naguWindows) {
    if (unixMs >= window.startMs && unixMs <= window.endMs) health.set(window.svid, false);
  }
  return health;
}

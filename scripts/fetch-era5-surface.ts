// Copernicus C3S ERA5 hourly 2 m temperature and 2 m dewpoint temperature for the scenario's radio sites
// (time-series product, CSV). Used for the ITU-R P.453 wet refractivity N_wet that drives ITU-R P.618
// tropospheric scintillation. Same CDS credentials as fetch-era5.ts (never written to the repository).
//
// Usage: node scripts/fetch-era5-surface.ts [--from=YYYY-MM-DD] [--to=YYYY-MM-DD]

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { emptyDatasets } from '../server/data/datasets.ts';
import { parseEra5SurfaceCsv } from '../server/environment/scintillation.ts';
import { createDefaultScenario, DEFAULT_EPOCH_ISO } from '../server/scenarios/defaultScenario.ts';
import { WORLD_SITES } from '../server/scenarios/worldScenario.ts';

const DATASET = 'reanalysis-era5-single-levels-timeseries';
const output = join(import.meta.dirname, '..', 'data/copernicus');

function apiKey(): { url: string; key: string } {
  let url = process.env['CDSAPI_URL'] ?? 'https://cds.climate.copernicus.eu/api';
  let key = process.env['CDSAPI_KEY'] ?? '';
  const rc = join(homedir(), '.cdsapirc');
  if (!key && existsSync(rc)) {
    for (const line of readFileSync(rc, 'utf8').split(/\r?\n/)) {
      const match = /^\s*(url|key)\s*:\s*(\S+)/.exec(line);
      if (match?.[1] === 'url' && match[2]) url = match[2];
      if (match?.[1] === 'key' && match[2]) key = match[2];
    }
  }
  if (!key) throw new Error('No CDS API key: set CDSAPI_KEY or create ~/.cdsapirc');
  return { url: url.replace(/\/$/, ''), key };
}

const arg = (name: string) => process.argv.find((value) => value.startsWith(`--${name}=`))?.split('=')[1];
const from = arg('from') ?? DEFAULT_EPOCH_ISO.slice(0, 10);
const to = arg('to') ?? DEFAULT_EPOCH_ISO.slice(0, 10);
const { url, key } = apiKey();
const headers = { 'PRIVATE-TOKEN': key, 'Content-Type': 'application/json', 'User-Agent': 'MINERVA-fetch-era5-surface/0.1' };

async function api(path: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetch(path.startsWith('http') ? path : `${url}${path}`, { ...init, headers: { ...headers, ...(init.headers ?? {}) } });
  const text = await response.text();
  if (!response.ok) throw new Error(`CDS ${response.status} ${path}: ${text.slice(0, 500)}`);
  return text ? (JSON.parse(text) as unknown) : null;
}

/** The CDS may wrap the CSV in a zip archive (first member, stored or deflate). */
function unzip(bytes: Buffer): Buffer {
  if (bytes.subarray(0, 2).toString('latin1') !== 'PK') return bytes;
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const entry = bytes.readUInt32LE(end + 16);
  const method = bytes.readUInt16LE(entry + 10);
  const size = bytes.readUInt32LE(entry + 20);
  const local = bytes.readUInt32LE(entry + 42);
  const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
  const data = bytes.subarray(start, start + size);
  return method === 8 ? inflateRawSync(data) : data;
}

mkdirSync(output, { recursive: true });
let failures = 0;
// --world: the radio sites of the world-scale scenario (real station coordinates) instead of the Turin exercise.
const radioSites = process.argv.includes('--world')
  ? WORLD_SITES.filter((site) => site.kind !== 'server').map((site) => ({
      id: site.id,
      position: { latitudeDeg: site.latitudeDeg, longitudeDeg: site.longitudeDeg },
    }))
  : createDefaultScenario(emptyDatasets()).groundNodes.filter((candidate) => candidate.interfaces.length > 0);
for (const node of radioSites) {
  const { latitudeDeg: latitude, longitudeDeg: longitude } = node.position;
  console.log(`ERA5 t2m + d2m for ${node.id} (${latitude}, ${longitude}) ${from} → ${to}`);
  try {
    const body = {
      inputs: { variable: ['2m_temperature', '2m_dewpoint_temperature'], location: { latitude, longitude }, date: [`${from}/${to}`], data_format: 'csv' },
    };
    const job = (await api(`/retrieve/v1/processes/${DATASET}/execution`, { method: 'POST', body: JSON.stringify(body) })) as { jobID: string; status: string };
    let status = job.status;
    for (let attempt = 0; attempt < 360 && !['successful', 'failed', 'rejected', 'dismissed'].includes(status); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      status = ((await api(`/retrieve/v1/jobs/${job.jobID}`)) as { status: string }).status;
    }
    if (status !== 'successful') throw new Error(`job ${job.jobID} ended ${status}`);
    const href = ((await api(`/retrieve/v1/jobs/${job.jobID}/results`)) as { asset: { value: { href: string } } }).asset.value.href;
    const csv = unzip(Buffer.from(await (await fetch(href)).arrayBuffer())).toString('utf8');
    const samples = parseEra5SurfaceCsv(csv);
    const path = join(output, `era5-surface-${node.id}.csv`);
    writeFileSync(path, csv);
    writeFileSync(
      `${path}.meta.json`,
      `${JSON.stringify(
        {
          retrievedIso: new Date().toISOString(),
          sourceUrl: `${url}/retrieve/v1/processes/${DATASET}/execution`,
          datasetIdentifier: `C3S ERA5 hourly time series (${DATASET}), 2m_temperature + 2m_dewpoint_temperature, ${latitude}/${longitude}, ${from}..${to}, CDS job ${job.jobID}`,
          licence: 'Licence to use Copernicus Products; generated using Copernicus Climate Change Service information',
          sha256: createHash('sha256').update(csv).digest('hex'),
          bytes: Buffer.byteLength(csv),
          samples: samples.length,
          scenarioEpochIso: DEFAULT_EPOCH_ISO,
        },
        null,
        2,
      )}\n`,
    );
    console.log(`  wrote ${path}: ${samples.length} hourly samples`);
  } catch (error) {
    failures++;
    console.error(`  FAILED: ${error instanceof Error ? error.message : String(error)}`);
  }
}
if (failures > 0) process.exit(1);

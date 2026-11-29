// Copernicus C3S ERA5 hourly total column cloud liquid water (tclw) and 2 m temperature for the
// scenario's radio sites, from the full single-levels dataset (GRIB; the time-series product has no
// cloud water). Used for ITU-R P.840 cloud attenuation. 2 m temperature is fetched too so the GRIB
// decoder can be cross-checked against the independent CSV time-series product (tests/realData).
// Same CDS credentials as fetch-era5.ts (CDSAPI_KEY or ~/.cdsapirc; never written to the repository).
//
// Usage: node scripts/fetch-era5-cloud.ts [--from=YYYY-MM-DD] [--to=YYYY-MM-DD]

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { emptyDatasets } from '../server/data/datasets.ts';
import { parseGrib1 } from '../server/environment/grib1.ts';
import { createDefaultScenario, DEFAULT_EPOCH_ISO } from '../server/scenarios/defaultScenario.ts';

const DATASET = 'reanalysis-era5-single-levels';
const root = join(import.meta.dirname, '..');
const output = join(root, 'data/copernicus');

function credentials(): { url: string; key: string } {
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
const epochDay = DEFAULT_EPOCH_ISO.slice(0, 10);
const from = arg('from') ?? epochDay;
const to = arg('to') ?? epochDay;
const { url, key } = credentials();
const headers = { 'PRIVATE-TOKEN': key, 'Content-Type': 'application/json', 'User-Agent': 'MINERVA-fetch-era5-cloud/0.1' };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function api(path: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetch(path.startsWith('http') ? path : `${url}${path}`, { ...init, headers: { ...headers, ...(init.headers ?? {}) } });
  const text = await response.text();
  if (!response.ok) throw new Error(`CDS ${response.status} ${path}: ${text.slice(0, 500)}`);
  return text ? (JSON.parse(text) as unknown) : null;
}

function days(): { year: string[]; month: string[]; day: string[] } {
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  const set = { year: new Set<string>(), month: new Set<string>(), day: new Set<string>() };
  for (let time = start.getTime(); time <= end.getTime(); time += 86_400_000) {
    const iso = new Date(time).toISOString();
    set.year.add(iso.slice(0, 4));
    set.month.add(iso.slice(5, 7));
    set.day.add(iso.slice(8, 10));
  }
  return { year: [...set.year], month: [...set.month], day: [...set.day] };
}

async function retrieve(latitude: number, longitude: number): Promise<{ bytes: Buffer; jobId: string; request: unknown }> {
  // 0.5° box around the site (grid 0.25°): the nearest grid point is picked when loading.
  const north = Math.ceil((latitude + 0.25) * 4) / 4;
  const south = Math.floor((latitude - 0.25) * 4) / 4;
  const west = Math.floor((longitude - 0.25) * 4) / 4;
  const east = Math.ceil((longitude + 0.25) * 4) / 4;
  const request = {
    product_type: ['reanalysis'],
    variable: ['total_column_cloud_liquid_water', '2m_temperature'],
    ...days(),
    time: Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, '0')}:00`),
    area: [north, west, south, east],
    data_format: 'grib',
    download_format: 'unarchived',
  };
  const job = (await api(`/retrieve/v1/processes/${DATASET}/execution`, { method: 'POST', body: JSON.stringify({ inputs: request }) })) as {
    jobID: string;
    status: string;
  };
  console.log(`  job ${job.jobID} ${job.status}`);
  let status = job.status;
  for (let attempt = 0; attempt < 720 && !['successful', 'failed', 'rejected', 'dismissed'].includes(status); attempt++) {
    await sleep(5000);
    status = ((await api(`/retrieve/v1/jobs/${job.jobID}`)) as { status: string }).status;
  }
  if (status !== 'successful') throw new Error(`job ${job.jobID} ended ${status}`);
  const results = (await api(`/retrieve/v1/jobs/${job.jobID}/results`)) as { asset: { value: { href: string } } };
  const download = await fetch(results.asset.value.href);
  if (!download.ok) throw new Error(`download ${download.status}`);
  return { bytes: Buffer.from(await download.arrayBuffer()), jobId: job.jobID, request };
}

mkdirSync(output, { recursive: true });
const scenario = createDefaultScenario(emptyDatasets());
let failures = 0;
for (const node of scenario.groundNodes.filter((candidate) => candidate.interfaces.length > 0)) {
  const { latitudeDeg, longitudeDeg } = node.position;
  console.log(`ERA5 ${DATASET} tclw + 2t for ${node.id} (${latitudeDeg}, ${longitudeDeg}) ${from} → ${to}`);
  try {
    const { bytes, jobId, request } = await retrieve(latitudeDeg, longitudeDeg);
    const messages = parseGrib1(bytes);
    const path = join(output, `era5-cloud-${node.id}.grib`);
    writeFileSync(path, bytes);
    writeFileSync(
      `${path}.meta.json`,
      `${JSON.stringify(
        {
          retrievedIso: new Date().toISOString(),
          sourceUrl: `${url}/retrieve/v1/processes/${DATASET}/execution`,
          datasetIdentifier: `C3S ERA5 hourly single levels (${DATASET}), total_column_cloud_liquid_water + 2m_temperature, CDS job ${jobId}`,
          request,
          licence: 'Licence to use Copernicus Products; generated using Copernicus Climate Change Service information',
          sha256: createHash('sha256').update(bytes).digest('hex'),
          bytes: bytes.length,
          gribMessages: messages.length,
          scenarioEpochIso: DEFAULT_EPOCH_ISO,
        },
        null,
        2,
      )}\n`,
    );
    const cloud = messages.filter((message) => message.parameter === 78);
    const max = Math.max(...cloud.flatMap((message) => message.values));
    console.log(`  wrote ${path}: ${messages.length} GRIB messages (${cloud.length} tclw), max tclw ${max.toFixed(3)} kg/m²`);
  } catch (error) {
    failures++;
    console.error(`  FAILED: ${error instanceof Error ? error.message : String(error)}`);
  }
}
if (failures > 0) process.exit(1);

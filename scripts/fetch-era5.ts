// Copernicus C3S ERA5 hourly time series (total precipitation) for the scenario's
// radio sites, via the CDS retrieve API (OGC API - Processes). Requires a personal
// CDS account: the API key is read from the CDSAPI_KEY environment variable or from
// ~/.cdsapirc ("key: <token>") and is never written into the repository or data/.
// The dataset licence must have been accepted on the CDS website by the account owner.
//
// Usage: node scripts/fetch-era5.ts [--from=YYYY-MM-DD] [--to=YYYY-MM-DD]

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { emptyDatasets } from '../server/data/datasets.ts';
import { parseEra5TimeseriesCsv } from '../server/environment/precipitation.ts';
import { createDefaultScenario, DEFAULT_EPOCH_ISO } from '../server/scenarios/defaultScenario.ts';
import { WORLD_SITES } from '../server/scenarios/worldScenario.ts';

const DATASET = 'reanalysis-era5-single-levels-timeseries';
const root = join(import.meta.dirname, '..');
const output = join(root, 'data/copernicus');

function credentials(): { url: string; key: string } {
  const fromEnv = process.env['CDSAPI_KEY'];
  let url = process.env['CDSAPI_URL'] ?? 'https://cds.climate.copernicus.eu/api';
  let key = fromEnv ?? '';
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
const headers = { 'PRIVATE-TOKEN': key, 'Content-Type': 'application/json', 'User-Agent': 'MINERVA-fetch-era5/0.1' };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function api(path: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetch(path.startsWith('http') ? path : `${url}${path}`, { ...init, headers: { ...headers, ...(init.headers ?? {}) } });
  const text = await response.text();
  if (!response.ok) throw new Error(`CDS ${response.status} ${path}: ${text.slice(0, 500)}`);
  return text ? (JSON.parse(text) as unknown) : null;
}

async function retrieve(latitude: number, longitude: number): Promise<{ bytes: Buffer; requestUrl: string; jobId: string }> {
  const body = { inputs: { variable: ['total_precipitation'], location: { latitude, longitude }, date: [`${from}/${to}`], data_format: 'csv' } };
  const job = (await api(`/retrieve/v1/processes/${DATASET}/execution`, { method: 'POST', body: JSON.stringify(body) })) as { jobID: string; status: string };
  console.log(`  job ${job.jobID} ${job.status}`);
  let status = job.status;
  for (let attempt = 0; attempt < 360 && !['successful', 'failed', 'rejected', 'dismissed'].includes(status); attempt++) {
    await sleep(5000);
    status = ((await api(`/retrieve/v1/jobs/${job.jobID}`)) as { status: string }).status;
  }
  if (status !== 'successful') {
    const detail = await api(`/retrieve/v1/jobs/${job.jobID}?log=true&request=true`).catch((error: unknown) => String(error));
    throw new Error(`job ${job.jobID} ended ${status}: ${JSON.stringify(detail).slice(0, 800)}`);
  }
  const results = (await api(`/retrieve/v1/jobs/${job.jobID}/results`)) as { asset: { value: { href: string } } };
  const href = results.asset.value.href;
  const download = await fetch(href);
  if (!download.ok) throw new Error(`download ${download.status} ${href}`);
  return { bytes: Buffer.from(await download.arrayBuffer()), requestUrl: `${url}/retrieve/v1/processes/${DATASET}/execution`, jobId: job.jobID };
}

/** The CDS may deliver the CSV inside a zip archive; extract the single CSV member. */
function csvFrom(bytes: Buffer): string {
  if (bytes.subarray(0, 2).toString('latin1') !== 'PK') return bytes.toString('utf8');
  // Minimal zip reader. Sizes come from the central directory (local headers may defer them to a
  // data descriptor); the first .csv member is extracted (stored or deflate).
  const endOfDirectory = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (endOfDirectory < 0) throw new Error('zip: end of central directory not found');
  const entries = bytes.readUInt16LE(endOfDirectory + 10);
  let entry = bytes.readUInt32LE(endOfDirectory + 16);
  for (let index = 0; index < entries; index++) {
    if (bytes.readUInt32LE(entry) !== 0x02014b50) throw new Error('zip: bad central directory entry');
    const method = bytes.readUInt16LE(entry + 10);
    const compressedSize = bytes.readUInt32LE(entry + 20);
    const nameLength = bytes.readUInt16LE(entry + 28);
    const extraLength = bytes.readUInt16LE(entry + 30);
    const commentLength = bytes.readUInt16LE(entry + 32);
    const localHeader = bytes.readUInt32LE(entry + 42);
    const name = bytes.subarray(entry + 46, entry + 46 + nameLength).toString('utf8');
    entry += 46 + nameLength + extraLength + commentLength;
    if (!name.toLowerCase().endsWith('.csv')) continue;
    const start = localHeader + 30 + bytes.readUInt16LE(localHeader + 26) + bytes.readUInt16LE(localHeader + 28);
    const data = bytes.subarray(start, start + compressedSize);
    if (method === 0) return data.toString('utf8');
    if (method === 8) return inflateRawSync(data).toString('utf8');
    throw new Error(`zip: unsupported compression method ${method}`);
  }
  throw new Error('zip: no CSV member');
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
  const { latitudeDeg, longitudeDeg } = node.position;
  console.log(`ERA5 ${DATASET} tp for ${node.id} (${latitudeDeg}, ${longitudeDeg}) ${from} → ${to}`);
  try {
    const { bytes, requestUrl, jobId } = await retrieve(latitudeDeg, longitudeDeg);
    const csv = csvFrom(bytes);
    const series = parseEra5TimeseriesCsv(csv, node.id, `copernicus-era5-${node.id}`);
    const path = join(output, `era5-${node.id}.csv`);
    writeFileSync(path, csv);
    const meta = {
      retrievedIso: new Date().toISOString(),
      sourceUrl: requestUrl,
      datasetIdentifier: `C3S ERA5 hourly time series (${DATASET}), total_precipitation, ${latitudeDeg}/${longitudeDeg}, ${from}..${to}, CDS job ${jobId}`,
      licence: 'Licence to use Copernicus Products; generated using Copernicus Climate Change Service information',
      sha256: createHash('sha256').update(csv).digest('hex'),
      bytes: Buffer.byteLength(csv),
      samples: series.samples.length,
      scenarioEpochIso: DEFAULT_EPOCH_ISO,
    };
    writeFileSync(`${path}.meta.json`, `${JSON.stringify(meta, null, 2)}\n`);
    const max = Math.max(...series.samples.map((sample) => sample.meanRateMmPerHour));
    console.log(`  wrote era5-${node.id}.csv: ${series.samples.length} hourly samples, max ${max.toFixed(2)} mm/h`);
  } catch (error) {
    failures++;
    console.error(`  FAILED: ${error instanceof Error ? error.message : String(error)}`);
  }
}
process.exitCode = failures === 0 ? 0 : 1;

// Copernicus Data Space Ecosystem CSV Catalogue API (anonymous, no credentials):
// downloads one genuine catalogue CSV and the publisher's SHA-256 (`sha256_hash`), checks the
// digest over the exact downloaded bytes and stores the file for the integrity workflow.
// The bulk "Earth-observation product transfer" service then carries these bytes through the
// simulated satellite network and the destination verifies them against the published digest.
//
// Usage: node scripts/fetch-catalogue.ts [--id=<Csvs id>] [--collection=SENTINEL-6] [--date=YYYY-MM-DD] [--max-bytes=600000]
// Default: the Sentinel-6 catalogue for the day before the scenario epoch, which is small enough
// (~68 kB) to be transferred several times within the 10-minute flagship run.
// https://documentation.dataspace.copernicus.eu/APIs/CSVCatalogueAPI.html

import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_EPOCH_ISO } from '../server/scenarios/defaultScenario.ts';

const API = 'https://api.csv.dataspace.copernicus.eu/odata/v1';
const HEADERS = { 'User-Agent': 'MINERVA-fetch-catalogue/0.1', Accept: 'application/json' };
const output = join(import.meta.dirname, '..', 'data/copernicus/catalogue');

interface CsvEntry {
  id: string;
  display_name: string;
  name: string;
  file_size: number;
  ContentDate: string;
  FirstPublishedDate: string;
  CreatedDate: string;
  LastModified: string;
  sha256_hash: string;
  collection?: { display_name?: string };
}

const arg = (name: string) => process.argv.find((value) => value.startsWith(`--${name}=`))?.split('=')[1];

async function json(url: string): Promise<unknown> {
  const response = await fetch(url, { headers: HEADERS });
  if (!response.ok) throw new Error(`CSV Catalogue API ${response.status} ${url}: ${(await response.text()).slice(0, 300)}`);
  return response.json() as Promise<unknown>;
}

function isEntry(value: unknown): value is CsvEntry {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record['id'] === 'string' &&
    typeof record['display_name'] === 'string' &&
    typeof record['sha256_hash'] === 'string' &&
    typeof record['file_size'] === 'number'
  );
}

async function pick(): Promise<CsvEntry> {
  const id = arg('id');
  if (id) {
    const entry = await json(`${API}/Csvs(${id})`);
    if (!isEntry(entry)) throw new Error('Unexpected entry layout');
    return entry;
  }
  const collection = arg('collection') ?? 'SENTINEL-6';
  const date = arg('date') ?? new Date(Date.parse(DEFAULT_EPOCH_ISO) - 86_400_000).toISOString().slice(0, 10);
  const maxBytes = Number(arg('max-bytes') ?? 600_000);
  const query = new URLSearchParams({ $filter: `Collection/Name eq '${collection}' and ContentDate eq ${date}`, $top: '50' });
  const listing = (await json(`${API}/Csvs?${query.toString()}`)) as { value?: unknown[] };
  // Header-only files (no products that day) are skipped: they would prove nothing.
  const candidates = (listing.value ?? []).filter(isEntry).filter((entry) => entry.file_size > 1024 && entry.file_size <= maxBytes);
  candidates.sort((a, b) => a.file_size - b.file_size);
  const chosen = candidates[0];
  if (!chosen) throw new Error(`No ${collection} catalogue for ${date} between 1 kB and ${maxBytes} B`);
  return chosen;
}

const entry = await pick();
const response = await fetch(`${API}/Csvs(${entry.id})/$value`, { headers: { 'User-Agent': HEADERS['User-Agent'] } });
if (!response.ok) throw new Error(`Download failed: ${response.status}`);
const bytes = Buffer.from(await response.arrayBuffer());
const calculated = createHash('sha256').update(bytes).digest('hex');
const published = entry.sha256_hash.toLowerCase();
if (bytes.length !== entry.file_size) throw new Error(`Size ${bytes.length} B differs from published file_size ${entry.file_size} B`);
if (calculated !== published) throw new Error(`SHA-256 mismatch: calculated ${calculated}, published ${published}`);

mkdirSync(output, { recursive: true });
for (const name of readdirSync(output)) rmSync(join(output, name)); // the loader expects exactly one catalogue file
const file = join(output, entry.display_name);
writeFileSync(file, bytes);
writeFileSync(`${file}.sha256`, `${published}  ${entry.display_name}\n`);
writeFileSync(
  `${file}.meta.json`,
  `${JSON.stringify(
    {
      source: 'Copernicus Data Space Ecosystem — CSV Catalogue API',
      url: `${API}/Csvs(${entry.id})/$value`,
      metadataUrl: `${API}/Csvs(${entry.id})`,
      documentation: 'https://documentation.dataspace.copernicus.eu/APIs/CSVCatalogueAPI.html',
      id: entry.id,
      displayName: entry.display_name,
      collection: entry.collection?.display_name ?? null,
      contentDate: entry.ContentDate,
      firstPublishedDate: entry.FirstPublishedDate,
      createdDate: entry.CreatedDate,
      lastModified: entry.LastModified,
      format: 'CSV, semicolon-delimited',
      fileSizeBytes: bytes.length,
      publishedSha256: published,
      calculatedSha256: calculated,
      retrievedAtIso: new Date().toISOString(),
      scope: 'The digest covers this catalogue file only, not the individual products it lists (whose MD5 values are columns in the file).',
    },
    null,
    2,
  )}\n`,
);
console.log(`${entry.display_name}: ${bytes.length} B, SHA-256 ${calculated} = published ✓`);

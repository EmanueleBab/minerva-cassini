// Extracts an offline vector basemap (OpenStreetMap-derived) for the World Map.
//
// Source: a Protomaps planet build (https://docs.protomaps.com/basemaps/downloads),
// which is published for download and redistribution under ODbL. Only a small
// tile pyramid is read with HTTP range requests (z0–5 world, z6–7 Europe, z8
// north-west Italy and Sardinia). Nothing is requested from tile.openstreetmap.org,
// so the OSM Foundation tile usage policy (no bulk/offline downloading from its
// tile servers) is respected. Output: data/basemap/{z}/{x}/{y}.mvt + metadata.json.
//
// Usage: node scripts/fetch-basemap.ts [--build=YYYYMMDD]

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PMTiles } from 'pmtiles';

const root = join(import.meta.dirname, '..');
const output = join(root, 'data/basemap');
const build = process.argv.find((arg) => arg.startsWith('--build='))?.slice('--build='.length) ?? '20261127';
const url = `https://build.protomaps.com/${build}.pmtiles`;

// Label glyphs (Noto Sans, SIL Open Font Licence) from the Protomaps basemaps-assets repository:
// Latin, Greek and Cyrillic ranges for the three font stacks the label layers use.
const FONT_STACKS = ['Noto Sans Regular', 'Noto Sans Medium', 'Noto Sans Italic'];
for (const stack of FONT_STACKS) {
  for (let start = 0; start < 1280; start += 256) {
    const range = `${start}-${start + 255}`;
    const response = await fetch(`https://protomaps.github.io/basemaps-assets/fonts/${encodeURIComponent(stack)}/${range}.pbf`);
    if (!response.ok) throw new Error(`glyphs ${stack} ${range}: HTTP ${response.status}`);
    mkdirSync(join(output, 'fonts', stack), { recursive: true });
    writeFileSync(join(output, 'fonts', stack, `${range}.pbf`), Buffer.from(await response.arrayBuffer()));
  }
}
console.log(`Glyphs: ${FONT_STACKS.length} font stacks × 5 ranges (Noto Sans, OFL)`);
if (process.argv.includes('--fonts-only')) process.exit(0);

interface Region {
  minZoom: number;
  maxZoom: number;
  west: number;
  south: number;
  east: number;
  north: number;
}

const REGIONS: Region[] = [
  { minZoom: 0, maxZoom: 5, west: -180, south: -85.05, east: 180, north: 85.05 },
  { minZoom: 6, maxZoom: 7, west: -12, south: 34, east: 32, north: 62 },
  { minZoom: 8, maxZoom: 8, west: 5.5, south: 38.5, east: 10.5, north: 46.5 },
];

function tileX(longitude: number, zoom: number): number {
  return Math.min(2 ** zoom - 1, Math.max(0, Math.floor(((longitude + 180) / 360) * 2 ** zoom)));
}

function tileY(latitude: number, zoom: number): number {
  const radians = (latitude * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(radians) + 1 / Math.cos(radians)) / Math.PI) / 2) * 2 ** zoom;
  return Math.min(2 ** zoom - 1, Math.max(0, Math.floor(y)));
}

const archive = new PMTiles(url);
const header = await archive.getHeader();
const metadata = (await archive.getMetadata()) as Record<string, unknown>;
console.log(`Protomaps build ${build}: tile type ${header.tileType}, zoom ${header.minZoom}–${header.maxZoom}`);

const jobs: Array<[number, number, number]> = [];
for (const region of REGIONS) {
  for (let zoom = region.minZoom; zoom <= region.maxZoom; zoom++) {
    for (let x = tileX(region.west, zoom); x <= tileX(region.east, zoom); x++) {
      for (let y = tileY(region.north, zoom); y <= tileY(region.south, zoom); y++) jobs.push([zoom, x, y]);
    }
  }
}

let bytes = 0;
let written = 0;
let empty = 0;
const queue = [...jobs];
async function worker(): Promise<void> {
  for (let job = queue.shift(); job; job = queue.shift()) {
    const [zoom, x, y] = job;
    const tile = await archive.getZxy(zoom, x, y);
    if (!tile) {
      empty++;
      continue;
    }
    const directory = join(output, String(zoom), String(x));
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, `${y}.mvt`), Buffer.from(tile.data));
    bytes += tile.data.byteLength;
    written++;
    if (written % 250 === 0) console.log(`  ${written}/${jobs.length} tiles, ${(bytes / 1e6).toFixed(1)} MB`);
  }
}
await Promise.all(Array.from({ length: 8 }, () => worker()));

const attribution = typeof metadata['attribution'] === 'string' ? metadata['attribution'] : '© OpenStreetMap contributors';
writeFileSync(
  join(output, 'metadata.json'),
  `${JSON.stringify(
    {
      retrievedIso: new Date().toISOString(),
      sourceUrl: url,
      datasetIdentifier: `Protomaps basemap build ${build} (schema ${String(metadata['version'] ?? '?')})`,
      licence:
        'Map data © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright); Protomaps basemap schema/tiles BSD/ODbL (https://protomaps.com)',
      attribution,
      regions: REGIONS,
      tiles: written,
      emptyTiles: empty,
      bytes,
      tileFormat: 'Mapbox Vector Tile (uncompressed)',
    },
    null,
    2,
  )}\n`,
);
console.log(`Wrote ${written} tiles (${(bytes / 1e6).toFixed(1)} MB), ${empty} empty; attribution: ${attribution}`);

// Reproducible acquisition of the European / public datasets MINERVA consumes.
// Every file is written under data/ together with a <file>.meta.json sidecar
// recording where and when it was retrieved and its SHA-256. Nothing is
// generated or interpolated here except the documented DEM resampling.
//
// Usage: node scripts/fetch-data.ts [--only=almanac,status,nagu,tori,gp,dem] [--force]
//
// Accounts: none needed for the sources below. ERA5 (Copernicus CDS) requires a
// personal CDS account/API key and is NOT fetched by this script.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fromUrl } from 'geotiff';
import { parseGscConstellationHtml } from '../server/data/gscStatus.ts';
import { emptyDatasets } from '../server/data/datasets.ts';
import { parseGalileoAlmanacXml } from '../server/orbital/galileoAlmanac.ts';
import { createDefaultScenario, DEFAULT_EPOCH_ISO } from '../server/scenarios/defaultScenario.ts';

const root = join(import.meta.dirname, '..');
const dataDirectory = join(root, 'data');
const userAgent = 'MINERVA-fetch-data/0.2 (research simulator; low-volume, one-off retrieval)';
const args = new Set(process.argv.slice(2));
const only =
  [...args]
    .find((arg) => arg.startsWith('--only='))
    ?.slice('--only='.length)
    .split(',') ?? null;
const force = args.has('--force');
const wanted = (step: string) => only === null || only.includes(step);
const epochMs = Date.parse(DEFAULT_EPOCH_ISO);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchBytes(url: string): Promise<{ status: number; bytes: Buffer }> {
  const response = await fetch(url, { headers: { 'User-Agent': userAgent } });
  return { status: response.status, bytes: Buffer.from(await response.arrayBuffer()) };
}

async function fetchOk(url: string): Promise<Buffer> {
  const { status, bytes } = await fetchBytes(url);
  if (status !== 200) throw new Error(`HTTP ${status} for ${url}`);
  return bytes;
}

function save(relativePath: string, bytes: Buffer | string, meta: { sourceUrl: string; datasetIdentifier: string; licence: string; notes?: string }): void {
  const path = join(dataDirectory, relativePath);
  mkdirSync(dirname(path), { recursive: true });
  const buffer = typeof bytes === 'string' ? Buffer.from(bytes, 'utf8') : bytes;
  writeFileSync(path, buffer);
  const sidecar = {
    retrievedIso: new Date().toISOString(),
    ...meta,
    sha256: createHash('sha256').update(buffer).digest('hex'),
    bytes: buffer.length,
    scenarioEpochIso: DEFAULT_EPOCH_ISO,
  };
  writeFileSync(`${path}.meta.json`, `${JSON.stringify(sidecar, null, 2)}\n`);
  console.log(`  wrote ${relativePath} (${buffer.length} B)`);
}

const GSC = 'https://www.gsc-europa.eu';
const GSC_LICENCE = 'GSC website content; see https://www.gsc-europa.eu/legal-notice (free use with acknowledgement of the source)';

async function fetchAlmanac(): Promise<void> {
  console.log('Galileo almanac (GSC)');
  const page = (await fetchOk(`${GSC}/gsc-products/almanac`)).toString('utf8');
  const links = [...new Set([...page.matchAll(/href="([^"]*\/files\/[^"]*\.xml)"/g)].map((match) => match[1] ?? ''))];
  // Pick the latest almanac issued at or before the scenario epoch (issueDate read from the file itself).
  for (const dayOffset of [0, 1, 2, 3, 4, 5, 6, 7]) {
    const day = new Date(epochMs - dayOffset * 86_400_000).toISOString().slice(0, 10);
    const link = links.find((candidate) => candidate.endsWith(`/${day}.xml`));
    if (!link) continue;
    const url = link.startsWith('http') ? link : `${GSC}${link}`;
    const xml = await fetchOk(url);
    const parsed = parseGalileoAlmanacXml(xml.toString('utf8'));
    if (parsed.issueDate && Date.parse(parsed.issueDate) > epochMs + 3_600_000) continue;
    save('galileo/almanac.xml', xml, {
      sourceUrl: url,
      datasetIdentifier: `GSC Galileo almanac ${day} (issueDate ${parsed.issueDate ?? '?'}, ${parsed.almanacs.length} SV)`,
      licence: GSC_LICENCE,
    });
    return;
  }
  throw new Error('No almanac issued within 7 days before the scenario epoch is listed on the GSC almanac page');
}

async function fetchStatusAndNagu(includeNagu: boolean, includeStatus: boolean): Promise<void> {
  console.log('Galileo constellation information (GSC)');
  const url = `${GSC}/system-service-status/constellation-information`;
  const html = (await fetchOk(url)).toString('utf8');
  const rows = parseGscConstellationHtml(html);
  if (includeStatus) {
    save('galileo/raw/constellation-information.html', html, {
      sourceUrl: url,
      datasetIdentifier: 'GSC constellation information page (raw snapshot)',
      licence: GSC_LICENCE,
    });
    save('galileo/constellation-status.json', `${JSON.stringify(rows, null, 2)}\n`, {
      sourceUrl: url,
      datasetIdentifier: `GSC constellation status table, ${rows.length} satellites (machine-transcribed from the page by server/data/gscStatus.ts)`,
      licence: GSC_LICENCE,
      notes: 'Status at retrieval time only',
    });
  }
  if (!includeNagu) return;
  console.log('NAGU notices (GSC)');
  const numbers = new Set<string>([...html.matchAll(/nagu-(\d{7})/g)].map((match) => match[1] ?? '').filter((id) => id !== ''));
  // Walk the epoch year's notices sequentially until three consecutive numbers do not exist.
  const year = new Date(epochMs).getUTCFullYear();
  let misses = 0;
  for (let sequence = 1; misses < 3 && sequence < 400; sequence++) {
    const id = `${year}${String(sequence).padStart(3, '0')}`;
    const { status } = await fetchBytes(`${GSC}/sites/default/files/NOTICE_ADVISORY_TO_GALILEO_USERS_NAGU_${id}.txt`);
    if (status === 200) {
      numbers.add(id);
      misses = 0;
    } else misses++;
    await sleep(300);
  }
  for (const id of [...numbers].sort()) {
    const noticeUrl = `${GSC}/sites/default/files/NOTICE_ADVISORY_TO_GALILEO_USERS_NAGU_${id}.txt`;
    const { status, bytes } = await fetchBytes(noticeUrl);
    if (status !== 200) {
      console.warn(`  NAGU ${id}: HTTP ${status}, skipped`);
      continue;
    }
    save(`galileo/nagu/NAGU_${id}.txt`, bytes, { sourceUrl: noticeUrl, datasetIdentifier: `NAGU ${id}`, licence: GSC_LICENCE });
    await sleep(300);
  }
}

async function fetchTori(): Promise<void> {
  console.log('EPN TORI00ITA daily RINEX 3 (BKG EUREF data centre)');
  const date = new Date(epochMs);
  const year = date.getUTCFullYear();
  const dayOfYear = Math.floor((Date.UTC(year, date.getUTCMonth(), date.getUTCDate()) - Date.UTC(year, 0, 1)) / 86_400_000) + 1;
  const doy = String(dayOfYear).padStart(3, '0');
  const name = `TORI00ITA_R_${year}${doy}0000_01D_30S_MO.crx.gz`;
  const url = `https://igs.bkg.bund.de/root_ftp/EUREF/obs/${year}/${doy}/${name}`;
  save(`receiver/${name}`, await fetchOk(url), {
    sourceUrl: url,
    datasetIdentifier: `EPN TORI00ITA ${year}-${doy} 24 h, 30 s, mixed GNSS, Compact RINEX 3`,
    licence: 'EUREF Permanent Network data, CC BY 4.0 (https://epncb.oma.be/_dataproducts/data_policy.php)',
  });
}

async function fetchGp(): Promise<void> {
  console.log('CelesTrak GP (OneWeb group, OMM JSON)');
  const relative = 'orbital/celestrak-oneweb.json';
  const path = join(dataDirectory, relative);
  // CelesTrak asks clients not to re-download unchanged GP data (updates ~every 2 h).
  if (!force && existsSync(path) && Date.now() - statSync(path).mtimeMs < 2 * 3_600_000) {
    console.log('  kept existing file (< 2 h old; use --force to override)');
    return;
  }
  const url = 'https://celestrak.org/NORAD/elements/gp.php?GROUP=oneweb&FORMAT=json';
  const bytes = await fetchOk(url);
  const records = JSON.parse(bytes.toString('utf8')) as Array<{ EPOCH?: string }>;
  const ages = records.map((record) => Math.abs(Date.parse(`${record.EPOCH ?? ''}Z`) - epochMs) / 86_400_000).filter(Number.isFinite);
  const maxAge = Math.max(...ages);
  if (maxAge > 7) console.warn(`  warning: some element sets are ${maxAge.toFixed(1)} days from the scenario epoch (CelesTrak serves current elements only)`);
  save(relative, bytes, {
    sourceUrl: url,
    datasetIdentifier: `CelesTrak GP group "oneweb", ${records.length} element sets`,
    licence:
      'CelesTrak GP data (sourced from 18th Space Defense Squadron / space-track.org); free use with attribution, see https://celestrak.org/webmaster.php',
  });
}

interface DemWindow {
  siteNodeId: string;
  latitudeDeg: number;
  longitudeDeg: number;
}

const DEM_HALF_WIDTH_LAT_DEG = 0.3;
const DEM_BLOCK = 6; // 1″ → 6″ by block maximum (terrain profile is sampled every 250 m)

function demTileName(latitude: number, longitude: number): string {
  const ns = latitude >= 0 ? 'N' : 'S';
  const ew = longitude >= 0 ? 'E' : 'W';
  return `Copernicus_DSM_COG_10_${ns}${String(Math.abs(latitude)).padStart(2, '0')}_00_${ew}${String(Math.abs(longitude)).padStart(3, '0')}_00_DEM`;
}

async function fetchDemForSite(site: DemWindow): Promise<void> {
  const halfLon = DEM_HALF_WIDTH_LAT_DEG / Math.cos((site.latitudeDeg * Math.PI) / 180) + 0.01;
  const south = site.latitudeDeg - DEM_HALF_WIDTH_LAT_DEG;
  const north = site.latitudeDeg + DEM_HALF_WIDTH_LAT_DEG;
  const west = site.longitudeDeg - halfLon;
  const east = site.longitudeDeg + halfLon;
  const step = 1 / 3600;
  // Output grid of 1″ cell centres aligned with the Copernicus pixel centres. The AWS COG tiles are
  // GTRasterTypeGeoKey = PixelIsPoint with the tie point on whole degrees, so below 50° latitude
  // pixel centres fall on whole arc-seconds (checked per tile below).
  const columns = Math.floor((east - west) / step / DEM_BLOCK) * DEM_BLOCK;
  const rows = Math.floor((north - south) / step / DEM_BLOCK) * DEM_BLOCK;
  const lon0 = Math.round(west * 3600) / 3600;
  const lat0 = Math.round(south * 3600) / 3600;
  const fine = new Float32Array(columns * rows).fill(Number.NaN);
  const tiles: string[] = [];
  for (let tileLat = Math.floor(south); tileLat <= Math.floor(north); tileLat++) {
    for (let tileLon = Math.floor(west); tileLon <= Math.floor(east); tileLon++) {
      const name = demTileName(tileLat, tileLon);
      const url = `https://copernicus-dem-30m.s3.amazonaws.com/${name}/${name}.tif`;
      const tiff = await fromUrl(url);
      const image = await tiff.getImage();
      const [originLon, originLat] = image.getOrigin();
      const [resLon, resLat] = image.getResolution();
      if (originLon === undefined || originLat === undefined || resLon === undefined || resLat === undefined) throw new Error(`${name}: no geotransform`);
      const noData = image.getGDALNoData();
      // PixelIsPoint (2): the tie point is a pixel centre; PixelIsArea (1): it is a pixel corner.
      const centreOffset = (image.getGeoKeys() as { GTRasterTypeGeoKey?: number } | null)?.GTRasterTypeGeoKey === 2 ? 0 : 0.5;
      const width = image.getWidth();
      const height = image.getHeight();
      const colOf = (lon: number) => Math.round((lon - originLon) / resLon - centreOffset);
      const rowOf = (lat: number) => Math.round((lat - originLat) / resLat - centreOffset);
      const x0 = Math.max(0, colOf(lon0));
      const x1 = Math.min(width, colOf(lon0 + (columns - 1) * step) + 1);
      const y0 = Math.max(0, rowOf(lat0 + (rows - 1) * step));
      const y1 = Math.min(height, rowOf(lat0) + 1);
      if (x1 <= x0 || y1 <= y0) continue;
      if (Math.abs(Math.abs(resLat) - step) > 1e-9 || Math.abs(resLon - step) > 1e-9) throw new Error(`${name}: unexpected resolution ${resLon}×${resLat}`);
      const raster = (await image.readRasters({ window: [x0, y0, x1, y1], samples: [0], interleave: true })) as unknown as ArrayLike<number>;
      const windowWidth = x1 - x0;
      for (let y = y0; y < y1; y++) {
        const lat = originLat + (y + centreOffset) * resLat;
        const row = Math.round((lat - lat0) / step);
        if (row < 0 || row >= rows) continue;
        for (let x = x0; x < x1; x++) {
          const lon = originLon + (x + centreOffset) * resLon;
          const column = Math.round((lon - lon0) / step);
          if (column < 0 || column >= columns) continue;
          const value = raster[(y - y0) * windowWidth + (x - x0)];
          if (value === undefined || (noData !== null && value === noData) || value < -1000) continue;
          fine[row * columns + column] = value;
        }
      }
      tiles.push(url);
    }
  }
  // Block maximum: conservative for obstruction (never lowers a ridge); any no-data cell makes the block no-data.
  const lines: string[] = [];
  let missing = 0;
  for (let blockRow = 0; blockRow < rows / DEM_BLOCK; blockRow++) {
    for (let blockColumn = 0; blockColumn < columns / DEM_BLOCK; blockColumn++) {
      let maximum = Number.NEGATIVE_INFINITY;
      let valid = true;
      for (let dy = 0; dy < DEM_BLOCK && valid; dy++) {
        for (let dx = 0; dx < DEM_BLOCK; dx++) {
          const value = fine[(blockRow * DEM_BLOCK + dy) * columns + blockColumn * DEM_BLOCK + dx] ?? Number.NaN;
          if (Number.isNaN(value)) {
            valid = false;
            break;
          }
          maximum = Math.max(maximum, value);
        }
      }
      const lon = lon0 + (blockColumn * DEM_BLOCK + (DEM_BLOCK - 1) / 2) * step;
      const lat = lat0 + (blockRow * DEM_BLOCK + (DEM_BLOCK - 1) / 2) * step;
      if (!valid) {
        missing++;
        continue;
      }
      lines.push(`${lon.toFixed(6)} ${lat.toFixed(6)} ${maximum.toFixed(2)}`);
    }
  }
  save(`copernicus/dem-${site.siteNodeId}.xyz`, `${lines.join('\n')}\n`, {
    sourceUrl: tiles.join(' '),
    datasetIdentifier: `Copernicus DEM GLO-30 Public (source COP-DEM_GLO-30-DGED; COG tiles on the AWS Open Data registry), ${tiles.length} tile(s), window ${south.toFixed(3)}–${north.toFixed(3)}°N ${west.toFixed(3)}–${east.toFixed(3)}°E, resampled 1″→${DEM_BLOCK}″ by block maximum${missing ? `, ${missing} blocks with no data omitted` : ''}`,
    licence:
      'Copernicus DEM © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved (Copernicus DEM licence; distribution described at https://registry.opendata.aws/copernicus-dem/ and https://copernicus-dem-30m.s3.amazonaws.com/readme.html)',
  });
}

async function fetchDem(): Promise<void> {
  console.log('Copernicus DEM GLO-30 (public COG tiles, AWS Open Data registry)');
  const scenario = createDefaultScenario(emptyDatasets());
  for (const node of scenario.groundNodes.filter((candidate) => candidate.interfaces.length > 0)) {
    await fetchDemForSite({ siteNodeId: node.id, latitudeDeg: node.position.latitudeDeg, longitudeDeg: node.position.longitudeDeg });
  }
}

console.log(`Scenario epoch ${DEFAULT_EPOCH_ISO}; data directory ${dataDirectory}`);
const steps: Array<[string, () => Promise<void>]> = [
  ['almanac', fetchAlmanac],
  ['status', () => fetchStatusAndNagu(wanted('nagu'), true)],
  ['tori', fetchTori],
  ['gp', fetchGp],
  ['dem', fetchDem],
];
if (!wanted('status') && wanted('nagu')) steps.push(['nagu', () => fetchStatusAndNagu(true, false)]);
let failures = 0;
for (const [name, run] of steps) {
  if (!wanted(name)) continue;
  try {
    await run();
  } catch (error) {
    failures++;
    console.error(`  ${name} FAILED: ${error instanceof Error ? error.message : String(error)}`);
  }
}
console.log('ERA5 is fetched separately: npm run fetch-era5 (needs a Copernicus CDS account; key in ~/.cdsapirc or CDSAPI_KEY).');
if (existsSync(join(dataDirectory, 'galileo/constellation-status.json'))) {
  const rows = JSON.parse(readFileSync(join(dataDirectory, 'galileo/constellation-status.json'), 'utf8')) as unknown[];
  console.log(`Constellation status rows: ${rows.length}`);
}
process.exitCode = failures === 0 ? 0 : 1;

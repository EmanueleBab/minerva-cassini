// "Latest Copernicus imagery at a point". The only MINERVA feature that needs
// internet access; it is never used by the simulation itself.
//
// 1. Scene discovery: the official Copernicus Data Space Ecosystem (CDSE) OData
//    catalogue — Sentinel-2 Level-2A products intersecting the point, newest first,
//    with cloud cover and quicklook (public, no account).
// 2. Full-resolution view: the same product (matched by its SAFE name) from the
//    public Sentinel-2 L2A Cloud-Optimised GeoTIFF archive on AWS Open Data
//    (Element 84 Earth Search STAC); only the 10 m true-colour (TCI) window
//    around the point is read via HTTP range requests and returned as PNG.
// Attribution required by the Copernicus licence: "Contains modified Copernicus
// Sentinel data <year>".

import { fromUrl } from 'geotiff';
import { encodePngRgb } from './png.ts';
import { toUtm, utmZoneFromEpsg } from './utm.ts';

const CDSE_ODATA = 'https://catalogue.dataspace.copernicus.eu/odata/v1/Products';
const EARTH_SEARCH = 'https://earth-search.aws.element84.com/v1/search';
const USER_AGENT = 'MINERVA-imagery/0.1';
const TIMEOUT_MS = 30_000;

export interface SceneSummary {
  id: string;
  name: string;
  platform: string;
  acquiredIso: string;
  cloudCoverPct: number | null;
  tileId: string | null;
  quicklookUrl: string | null;
  catalogueUrl: string;
}

export interface SceneSearch {
  latitudeDeg: number;
  longitudeDeg: number;
  searchedFromIso: string;
  scenes: SceneSummary[];
  source: string;
  attribution: string;
}

interface ODataProduct {
  Id: string;
  Name: string;
  ContentDate?: { Start?: string };
  Attributes?: Array<{ Name: string; Value: unknown }>;
  Assets?: Array<{ Type?: string; DownloadLink?: string }>;
}

function assertCoordinates(latitudeDeg: number, longitudeDeg: number): void {
  if (!Number.isFinite(latitudeDeg) || !Number.isFinite(longitudeDeg) || Math.abs(latitudeDeg) > 84 || Math.abs(longitudeDeg) > 180) {
    throw new Error('Latitude must be within ±84° (Sentinel-2/UTM coverage) and longitude within ±180°');
  }
}

async function fetchJson(url: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetch(url, { ...init, headers: { 'User-Agent': USER_AGENT, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${new URL(url).host}`);
  return response.json();
}

const searchCache = new Map<string, { atMs: number; value: SceneSearch }>();

export async function searchScenes(latitudeDeg: number, longitudeDeg: number, days = 45): Promise<SceneSearch> {
  assertCoordinates(latitudeDeg, longitudeDeg);
  const key = `${latitudeDeg.toFixed(3)},${longitudeDeg.toFixed(3)},${days}`;
  const cached = searchCache.get(key);
  if (cached && Date.now() - cached.atMs < 15 * 60_000) return cached.value;
  const fromIso = new Date(Date.now() - days * 86_400_000).toISOString();
  const filter = [
    "Collection/Name eq 'SENTINEL-2'",
    `OData.CSC.Intersects(area=geography'SRID=4326;POINT(${longitudeDeg.toFixed(5)} ${latitudeDeg.toFixed(5)})')`,
    "Attributes/OData.CSC.StringAttribute/any(att:att/Name eq 'productType' and att/OData.CSC.StringAttribute/Value eq 'S2MSI2A')",
    `ContentDate/Start gt ${fromIso}`,
  ].join(' and ');
  const url = `${CDSE_ODATA}?$filter=${encodeURIComponent(filter)}&$orderby=${encodeURIComponent('ContentDate/Start desc')}&$top=12&$expand=Assets&$expand=Attributes`;
  const body = (await fetchJson(url)) as { value?: ODataProduct[] };
  const scenes = (body.value ?? []).map((product): SceneSummary => {
    const attribute = (name: string) => product.Attributes?.find((candidate) => candidate.Name === name)?.Value;
    const cloud = attribute('cloudCover');
    const tile = /_T(\d{2}[A-Z]{3})_/.exec(product.Name)?.[1] ?? null;
    return {
      id: product.Id,
      name: product.Name,
      platform: product.Name.slice(0, 3).replace('S2', 'Sentinel-2'),
      acquiredIso: product.ContentDate?.Start ?? '',
      cloudCoverPct: typeof cloud === 'number' ? cloud : null,
      tileId: tile,
      quicklookUrl: product.Assets?.find((asset) => asset.Type === 'QUICKLOOK')?.DownloadLink ?? null,
      catalogueUrl: `${CDSE_ODATA}(${product.Id})`,
    };
  });
  const value: SceneSearch = {
    latitudeDeg,
    longitudeDeg,
    searchedFromIso: fromIso,
    scenes,
    source: 'Copernicus Data Space Ecosystem catalogue (OData), Sentinel-2 MSI Level-2A',
    attribution: `Contains modified Copernicus Sentinel data ${new Date().getUTCFullYear()}`,
  };
  searchCache.set(key, { atMs: Date.now(), value });
  return value;
}

const quicklookCache = new Map<string, Buffer>();

/** Proxies a CDSE quicklook (only URLs on the official catalogue host are accepted). */
export async function fetchQuicklook(sceneId: string): Promise<Buffer> {
  if (!/^[0-9a-f-]{36}$/i.test(sceneId)) throw new Error('Invalid scene id');
  const cached = quicklookCache.get(sceneId);
  if (cached) return cached;
  const product = (await fetchJson(`${CDSE_ODATA}(${sceneId})?$expand=Assets`)) as ODataProduct;
  const link = product.Assets?.find((asset) => asset.Type === 'QUICKLOOK')?.DownloadLink;
  if (!link || new URL(link).host !== 'catalogue.dataspace.copernicus.eu') throw new Error('No quicklook for this product');
  const response = await fetch(link, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Quicklook HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (quicklookCache.size > 50) quicklookCache.clear();
  quicklookCache.set(sceneId, bytes);
  return bytes;
}

export interface TrueColourCrop {
  png: Buffer;
  widthPx: number;
  heightPx: number;
  pixelSizeM: number;
  sourceUrl: string;
  epsg: number;
}

const cropCache = new Map<string, TrueColourCrop>();

/**
 * 10 m true-colour crop (TCI) of `productName` centred on the point, `sizePx` square.
 * Pixels outside the tile are black. Throws if the product is not in the public COG archive.
 */
export async function trueColourCrop(productName: string, latitudeDeg: number, longitudeDeg: number, sizePx = 512): Promise<TrueColourCrop> {
  assertCoordinates(latitudeDeg, longitudeDeg);
  if (!/^S2[ABC]_MSIL2A_\d{8}T\d{6}_N\d{4}_R\d{3}_T\d{2}[A-Z]{3}_\d{8}T\d{6}\.SAFE$/.test(productName)) throw new Error('Invalid Sentinel-2 L2A product name');
  const size = Math.max(64, Math.min(1024, Math.round(sizePx)));
  const key = `${productName}|${latitudeDeg.toFixed(4)}|${longitudeDeg.toFixed(4)}|${size}`;
  const cached = cropCache.get(key);
  if (cached) return cached;

  const stac = (await fetchJson(EARTH_SEARCH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ collections: ['sentinel-2-l2a'], query: { 's2:product_uri': { eq: productName } }, limit: 1 }),
  })) as { features?: Array<{ assets?: Record<string, { href?: string }> }> };
  const href = stac.features?.[0]?.assets?.['visual']?.href;
  if (!href) throw new Error('This scene is not (yet) in the public Sentinel-2 COG archive; only the quicklook is available');

  const image = await (await fromUrl(href)).getImage();
  const geoKeys = image.getGeoKeys() as { ProjectedCSTypeGeoKey?: number } | null;
  const epsg = geoKeys?.ProjectedCSTypeGeoKey;
  if (!epsg) throw new Error('TCI has no projected CRS');
  const { zone, north } = utmZoneFromEpsg(epsg);
  const point = toUtm(latitudeDeg, longitudeDeg, zone, north);
  const [originX, originY] = image.getOrigin();
  const [resX, resY] = image.getResolution();
  if (originX === undefined || originY === undefined || resX === undefined || resY === undefined) throw new Error('TCI has no geotransform');
  const centreColumn = Math.round((point.easting - originX) / resX);
  const centreRow = Math.round((point.northing - originY) / resY);
  const x0 = centreColumn - size / 2;
  const y0 = centreRow - size / 2;
  const width = image.getWidth();
  const height = image.getHeight();
  const readX0 = Math.max(0, x0);
  const readY0 = Math.max(0, y0);
  const readX1 = Math.min(width, x0 + size);
  const readY1 = Math.min(height, y0 + size);
  const rgb = new Uint8Array(size * size * 3);
  if (readX1 > readX0 && readY1 > readY0) {
    const raster = (await image.readRasters({ window: [readX0, readY0, readX1, readY1], samples: [0, 1, 2], interleave: true })) as unknown as Uint8Array;
    const readWidth = readX1 - readX0;
    for (let row = readY0; row < readY1; row++) {
      for (let column = readX0; column < readX1; column++) {
        const source = ((row - readY0) * readWidth + (column - readX0)) * 3;
        const target = ((row - y0) * size + (column - x0)) * 3;
        rgb[target] = raster[source] ?? 0;
        rgb[target + 1] = raster[source + 1] ?? 0;
        rgb[target + 2] = raster[source + 2] ?? 0;
      }
    }
  }
  // Swath edges and tile borders are black (no data); a mostly-empty window is not useful imagery.
  let empty = 0;
  for (let index = 0; index < rgb.length; index += 3) if (rgb[index] === 0 && rgb[index + 1] === 0 && rgb[index + 2] === 0) empty++;
  const coverage = 1 - empty / (size * size);
  if (coverage < 0.8) throw new Error(`Scene covers only ${(coverage * 100).toFixed(0)} % of this window (swath or tile edge)`);
  const crop: TrueColourCrop = { png: encodePngRgb(size, size, rgb), widthPx: size, heightPx: size, pixelSizeM: Math.abs(resX), sourceUrl: href, epsg };
  if (cropCache.size > 40) cropCache.clear();
  cropCache.set(key, crop);
  return crop;
}

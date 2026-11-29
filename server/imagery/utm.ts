// WGS84 geodetic → UTM (Transverse Mercator, Snyder 1987, USGS PP 1395 eqs. 8-9…8-15).
// Sub-metre accuracy within a zone — far below the 10 m Sentinel-2 pixel.

const A = 6_378_137;
const F = 1 / 298.257223563;
const E2 = F * (2 - F);
const EP2 = E2 / (1 - E2);
const K0 = 0.9996;

export interface UtmPoint {
  zone: number;
  north: boolean;
  easting: number;
  northing: number;
}

export function utmZoneFromEpsg(epsg: number): { zone: number; north: boolean } {
  if (epsg >= 32601 && epsg <= 32660) return { zone: epsg - 32600, north: true };
  if (epsg >= 32701 && epsg <= 32760) return { zone: epsg - 32700, north: false };
  throw new Error(`EPSG:${epsg} is not a WGS84 UTM zone`);
}

export function toUtm(latitudeDeg: number, longitudeDeg: number, zone: number, north: boolean): UtmPoint {
  const phi = (latitudeDeg * Math.PI) / 180;
  const lambda0 = (((zone - 1) * 6 - 180 + 3) * Math.PI) / 180;
  const lambda = (longitudeDeg * Math.PI) / 180;
  const n = A / Math.sqrt(1 - E2 * Math.sin(phi) ** 2);
  const t = Math.tan(phi) ** 2;
  const c = EP2 * Math.cos(phi) ** 2;
  const a = Math.cos(phi) * (lambda - lambda0);
  const m =
    A *
    ((1 - E2 / 4 - (3 * E2 ** 2) / 64 - (5 * E2 ** 3) / 256) * phi -
      ((3 * E2) / 8 + (3 * E2 ** 2) / 32 + (45 * E2 ** 3) / 1024) * Math.sin(2 * phi) +
      ((15 * E2 ** 2) / 256 + (45 * E2 ** 3) / 1024) * Math.sin(4 * phi) -
      ((35 * E2 ** 3) / 3072) * Math.sin(6 * phi));
  const easting = K0 * n * (a + ((1 - t + c) * a ** 3) / 6 + ((5 - 18 * t + t ** 2 + 72 * c - 58 * EP2) * a ** 5) / 120) + 500_000;
  let northing =
    K0 * (m + n * Math.tan(phi) * (a ** 2 / 2 + ((5 - t + 9 * c + 4 * c ** 2) * a ** 4) / 24 + ((61 - 58 * t + t ** 2 + 600 * c - 330 * EP2) * a ** 6) / 720));
  if (!north) northing += 10_000_000;
  return { zone, north, easting, northing };
}

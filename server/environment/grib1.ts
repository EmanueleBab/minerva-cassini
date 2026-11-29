// Minimal GRIB edition 1 decoder (WMO FM 92 GRIB, edition 1) for the ERA5 single-level fields MINERVA
// uses: regular latitude/longitude grid (GDS type 0), simple packing, no bitmap. Enough for small area
// extracts; anything else is rejected with an explicit error rather than decoded wrongly.
//
// value = (R + X · 2^E) / 10^D, R = IBM single-precision reference value, X = packed integer.

export interface Grib1Message {
  /** Parameter number (ECMWF table 128: 78 = tclw, 167 = 2t). */
  parameter: number;
  table: number;
  /** Validity time (UTC epoch ms) for analysis fields. */
  timeMs: number;
  ni: number;
  nj: number;
  latitude1Deg: number;
  longitude1Deg: number;
  latitude2Deg: number;
  longitude2Deg: number;
  dLatitudeDeg: number;
  dLongitudeDeg: number;
  /** Row-major as scanned (scanning mode 0: west→east, north→south). */
  values: number[];
}

const u24 = (bytes: Buffer, offset: number) => bytes.readUIntBE(offset, 3);
/** GRIB1 signed integers are sign-magnitude (high bit = sign). */
function signed(bytes: Buffer, offset: number, length: number): number {
  const raw = bytes.readUIntBE(offset, length);
  const sign = 2 ** (length * 8 - 1);
  return raw & sign ? -(raw - sign) : raw;
}

/** IBM System/360 single-precision float: sign, 7-bit base-16 exponent (bias 64), 24-bit fraction. */
export function ibmFloat(bytes: Buffer, offset: number): number {
  const word = bytes.readUInt32BE(offset);
  const sign = word >>> 31 ? -1 : 1;
  const exponent = (word >>> 24) & 0x7f;
  const mantissa = word & 0xffffff;
  return sign * (mantissa / 2 ** 24) * 16 ** (exponent - 64);
}

function readBits(bytes: Buffer, bitOffset: number, width: number): number {
  let value = 0;
  for (let bit = 0; bit < width; bit++) {
    const position = bitOffset + bit;
    value = value * 2 + (((bytes[position >> 3] ?? 0) >> (7 - (position & 7))) & 1);
  }
  return value;
}

export function parseGrib1(bytes: Buffer): Grib1Message[] {
  const messages: Grib1Message[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    const start = bytes.indexOf('GRIB', offset, 'latin1');
    if (start < 0) break;
    const edition = bytes[start + 7];
    if (edition !== 1) throw new Error(`GRIB edition ${edition} at byte ${start}: only edition 1 is supported`);
    const totalLength = u24(bytes, start + 4);
    // Section 1 (PDS)
    const pds = start + 8;
    const pdsLength = u24(bytes, pds);
    const table = bytes[pds + 3] ?? 0;
    const flags = bytes[pds + 7] ?? 0;
    const parameter = bytes[pds + 8] ?? 0;
    const century = bytes[pds + 24] ?? 21;
    const year = (century - 1) * 100 + (bytes[pds + 12] ?? 0);
    const timeMs = Date.UTC(year, (bytes[pds + 13] ?? 1) - 1, bytes[pds + 14] ?? 1, bytes[pds + 15] ?? 0, bytes[pds + 16] ?? 0);
    const decimalScale = signed(bytes, pds + 26, 2);
    if ((flags & 0x80) === 0) throw new Error('GRIB1 message without a grid description section');
    if (flags & 0x40) throw new Error('GRIB1 bitmaps are not supported');
    // Section 2 (GDS)
    const gds = pds + pdsLength;
    const gdsLength = u24(bytes, gds);
    if (bytes[gds + 5] !== 0) throw new Error(`GRIB1 grid type ${bytes[gds + 5]} not supported (regular lat/lon only)`);
    const ni = bytes.readUInt16BE(gds + 6);
    const nj = bytes.readUInt16BE(gds + 8);
    const latitude1Deg = signed(bytes, gds + 10, 3) / 1000;
    const longitude1Deg = signed(bytes, gds + 13, 3) / 1000;
    const latitude2Deg = signed(bytes, gds + 17, 3) / 1000;
    const longitude2Deg = signed(bytes, gds + 20, 3) / 1000;
    const dLongitudeDeg = bytes.readUInt16BE(gds + 23) / 1000;
    const dLatitudeDeg = bytes.readUInt16BE(gds + 25) / 1000;
    if ((bytes[gds + 27] ?? 0) !== 0) throw new Error(`GRIB1 scanning mode ${bytes[gds + 27]} not supported`);
    // Section 4 (BDS)
    const bds = gds + gdsLength;
    const bdsFlags = bytes[bds + 3] ?? 0;
    if (bdsFlags & 0xf0) throw new Error('GRIB1 complex/spherical-harmonic packing not supported');
    const binaryScale = signed(bytes, bds + 4, 2);
    const reference = ibmFloat(bytes, bds + 6);
    const bitsPerValue = bytes[bds + 10] ?? 0;
    const count = ni * nj;
    const values: number[] = [];
    const scale = 2 ** binaryScale;
    const divisor = 10 ** decimalScale;
    for (let index = 0; index < count; index++) {
      const packed = bitsPerValue === 0 ? 0 : readBits(bytes, (bds + 11) * 8 + index * bitsPerValue, bitsPerValue);
      values.push((reference + packed * scale) / divisor);
    }
    messages.push({ parameter, table, timeMs, ni, nj, latitude1Deg, longitude1Deg, latitude2Deg, longitude2Deg, dLatitudeDeg, dLongitudeDeg, values });
    offset = start + totalLength;
  }
  return messages;
}

/** Value at the grid point nearest to the site. */
export function nearestValue(message: Grib1Message, latitudeDeg: number, longitudeDeg: number): number | null {
  const row = Math.round((message.latitude1Deg - latitudeDeg) / message.dLatitudeDeg);
  const column = Math.round((longitudeDeg - message.longitude1Deg) / message.dLongitudeDeg);
  if (row < 0 || row >= message.nj || column < 0 || column >= message.ni) return null;
  return message.values[row * message.ni + column] ?? null;
}

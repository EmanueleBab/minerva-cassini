// Offline tests of the imagery helpers (the network calls themselves are exercised
// by the UI demo when internet is available).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { crc32, inflateSync } from 'node:zlib';
import { encodePngRgb } from '../server/imagery/png.ts';
import { toUtm, utmZoneFromEpsg } from '../server/imagery/utm.ts';

describe('PNG encoder', () => {
  test('valid signature, IHDR and CRCs; IDAT inflates to filtered rows', () => {
    const rgb = new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255]);
    const png = encodePngRgb(2, 2, rgb);
    assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    let offset = 8;
    const chunks: Record<string, Buffer> = {};
    while (offset < png.length) {
      const length = png.readUInt32BE(offset);
      const type = png.subarray(offset + 4, offset + 8).toString('ascii');
      const data = png.subarray(offset + 8, offset + 8 + length);
      assert.equal(png.readUInt32BE(offset + 8 + length), crc32(png.subarray(offset + 4, offset + 8 + length)) >>> 0, `${type} CRC`);
      chunks[type] = data;
      offset += 12 + length;
    }
    assert.equal(chunks['IHDR']?.readUInt32BE(0), 2);
    assert.equal(chunks['IHDR']?.[9], 2, 'truecolour');
    assert.deepEqual([...inflateSync(chunks['IDAT'] ?? Buffer.alloc(0))], [0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 255]);
    assert.throws(() => encodePngRgb(2, 2, new Uint8Array(3)));
  });
});

describe('UTM projection', () => {
  test('central meridian at 45°N: E = 500 000 m, N = 4 982 950 m (WGS84 reference value)', () => {
    const point = toUtm(45, 9, 32, true);
    assert.ok(Math.abs(point.easting - 500_000) < 0.01);
    assert.ok(Math.abs(point.northing - 4_982_950.4) < 1, `northing ${point.northing}`);
  });

  test('EPSG zone decoding and southern hemisphere false northing', () => {
    assert.deepEqual(utmZoneFromEpsg(32632), { zone: 32, north: true });
    assert.deepEqual(utmZoneFromEpsg(32733), { zone: 33, north: false });
    assert.throws(() => utmZoneFromEpsg(4326));
    // On the central meridian the projection is symmetric about the equator.
    assert.ok(Math.abs(toUtm(-10, 15, 33, false).northing - (10_000_000 - toUtm(10, 15, 33, true).northing)) < 1e-6);
  });
});

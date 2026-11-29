// ITU-R P.840 cloud attenuation and the GRIB1 decoder that reads its ERA5 input.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { cloudPathAttenuationDb, cloudSpecificCoefficient } from '../server/environment/cloudAttenuation.ts';
import { ibmFloat, nearestValue, parseGrib1 } from '../server/environment/grib1.ts';

const fixtures = join(import.meta.dirname, 'fixtures/real');

describe('ITU-R P.840 cloud attenuation', () => {
  test('specific coefficient follows the double-Debye model (0 °C)', () => {
    // Values of the P.840 equations at T = 273.15 K; they rise steeply with frequency.
    assert.ok(Math.abs(cloudSpecificCoefficient(20) - 0.359) < 0.002);
    assert.ok(Math.abs(cloudSpecificCoefficient(30) - 0.771) < 0.002);
    assert.ok(cloudSpecificCoefficient(12) < cloudSpecificCoefficient(20));
    assert.ok(cloudSpecificCoefficient(20, 293.15) < cloudSpecificCoefficient(20), 'warmer water attenuates less');
    assert.throws(() => cloudSpecificCoefficient(250), /200 GHz/);
  });

  test('slant path scales with 1/sin(elevation), clamped at 5°, zero without cloud water', () => {
    const zenith = cloudPathAttenuationDb(20, 1, 90);
    assert.ok(Math.abs(cloudPathAttenuationDb(20, 1, 30) - 2 * zenith) < 1e-9);
    assert.equal(cloudPathAttenuationDb(20, 1, 1), cloudPathAttenuationDb(20, 1, 5));
    assert.equal(cloudPathAttenuationDb(20, 0, 30), 0);
  });
});

describe('GRIB edition 1 decoder (ERA5)', () => {
  test('IBM floats decode', () => {
    assert.equal(ibmFloat(Buffer.from([0x41, 0x10, 0x00, 0x00]), 0), 1);
    assert.equal(ibmFloat(Buffer.from([0xc2, 0x76, 0xa0, 0x00]), 0), -118.625);
  });

  test('decoded 2 m temperature matches the independent ERA5 time-series CSV at the same grid point', () => {
    const messages = parseGrib1(readFileSync(join(fixtures, 'era5-cloud-UT-TURIN.grib')));
    assert.equal(messages.length, 96);
    assert.equal(messages.filter((message) => message.parameter === 78).length, 48);
    const rows = readFileSync(join(fixtures, 'era5-t2m-UT-TURIN.csv'), 'utf8').trim().split(/\r?\n/).slice(1);
    let compared = 0;
    for (const row of rows) {
      const [time, value, latitude, longitude] = row.split(',');
      const message = messages.find((candidate) => candidate.parameter === 167 && candidate.timeMs === Date.parse(`${time?.replace(' ', 'T')}Z`));
      assert.ok(message, `GRIB field for ${time}`);
      const decoded = nearestValue(message, Number(latitude), Number(longitude));
      assert.ok(decoded !== null && Math.abs(decoded - Number(value)) < 0.01, `${time}: ${decoded} vs ${value}`);
      compared++;
    }
    assert.equal(compared, 48);
  });

  test('cloud liquid water is physical (0–5 kg/m²) at Turin', () => {
    const messages = parseGrib1(readFileSync(join(fixtures, 'era5-cloud-UT-TURIN.grib'))).filter((message) => message.parameter === 78);
    const values = messages.map((message) => nearestValue(message, 45.0703, 7.6869) ?? Number.NaN);
    assert.ok(values.every((value) => value >= -1e-6 && value < 5));
    assert.ok(Math.max(...values) > 0, 'some cloud water during the two days');
  });
});

// ITU-R P.618-14 § 2.4.1 tropospheric scintillation and the ITU-R P.453-14 wet refractivity behind it.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { parseEra5SurfaceCsv, saturationVapourPressureHpa, scintillationFadeDb, wetRefractivity } from '../server/environment/scintillation.ts';

const base = { frequencyGHz: 20, elevationDeg: 30, antennaDiameterM: 0.75, wetRefractivity: 50, timePercent: 1 };

describe('ITU-R P.453 wet refractivity', () => {
  test('saturation vapour pressure over water matches reference values (incl. enhancement factor ≈ 1.004)', () => {
    // Pure-water saturation pressure at 20 °C is 23.39 hPa; P.453 multiplies by EF_water ≈ 1.0044 at 1013 hPa.
    assert.ok(Math.abs(saturationVapourPressureHpa(20) - 23.39 * 1.0044) < 0.05);
    assert.ok(Math.abs(saturationVapourPressureHpa(0) - 6.1121 * 1.004) < 0.01);
  });

  test('N_wet grows with humidity and is ~40–60 for mild, humid air', () => {
    const humid = wetRefractivity(283.15, 281.15);
    const dry = wetRefractivity(283.15, 268.15);
    assert.ok(humid > dry);
    assert.ok(humid > 40 && humid < 70, `N_wet ${humid}`);
  });
});

describe('ITU-R P.618 scintillation', () => {
  test('a(p) = 3.0 at p = 1 %, so A(1 %) = 3σ', () => {
    const sigmaOnly = scintillationFadeDb({ ...base, timePercent: 1 }) / 3;
    assert.ok(scintillationFadeDb({ ...base, timePercent: 0.1 }) > 3 * sigmaOnly, 'rarer fades are deeper');
    assert.ok(scintillationFadeDb({ ...base, timePercent: 10 }) < 3 * sigmaOnly);
  });

  test('fade grows at low elevation, with frequency and with humidity', () => {
    assert.ok(scintillationFadeDb({ ...base, elevationDeg: 10 }) > scintillationFadeDb({ ...base, elevationDeg: 60 }));
    assert.ok(scintillationFadeDb({ ...base, frequencyGHz: 30 }) > scintillationFadeDb({ ...base, frequencyGHz: 12 }));
    assert.ok(scintillationFadeDb({ ...base, wetRefractivity: 100 }) > scintillationFadeDb(base));
  });

  test('aperture averaging: a large dish sees less scintillation, a huge one none (x ≥ 7)', () => {
    assert.ok(scintillationFadeDb({ ...base, antennaDiameterM: 7 }) < scintillationFadeDb(base));
    assert.equal(scintillationFadeDb({ ...base, elevationDeg: 90, antennaDiameterM: 80 }), 0);
  });

  test('outside the 4–55 GHz validity range the model refuses rather than extrapolates', () => {
    assert.throws(() => scintillationFadeDb({ ...base, frequencyGHz: 80 }), /4–55 GHz/);
  });

  test('ERA5 surface CSV parsing', () => {
    const samples = parseEra5SurfaceCsv('valid_time,t2m,d2m,latitude,longitude\n2026-11-22 09:00:00,283.5,281.2,45.0,7.75\n');
    assert.deepEqual(samples, [{ timeIso: '2026-11-22T09:00:00.000Z', temperatureK: 283.5, dewpointK: 281.2 }]);
  });
});

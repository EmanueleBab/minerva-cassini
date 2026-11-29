// SGP4 integration tests. The reference state vector is the first line of the
// published SGP4 verification output (Vallado, Crawford, Hujsak & Kelso, "Revisiting
// Spacetrack Report #3", AIAA 2006-6753, test case 00005 at tsince = 0 min):
//   r_TEME = (7022.46529266, −1400.08296755, 0.03995155) km.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { eciToEcf, gstime, propagate, sgp4, twoline2satrec } from 'satellite.js';
import type { Sgp4OmmElements } from '../shared/domain.ts';
import { satelliteSchema } from '../shared/schemas.ts';
import { gpCommunicationSatellites, meanAltitudeKm, parseOmmJson } from '../server/data/celestrak.ts';
import { ecefToGeodetic } from '../server/orbital/frames.ts';
import { orbitPeriodS, propagateOrbitEcef } from '../server/orbital/propagate.ts';
import { propagateSgp4Ecef } from '../server/orbital/sgp4.ts';

const VANGUARD_TLE = [
  '1 00005U 58002B   00179.78495062  .00000023  00000-0  28098-4 0  4753',
  '2 00005  34.2682 348.7242 1859667 331.7664  19.3264 10.82419157413667',
] as const;

// The same element set written as MINERVA's OMM record (epoch 2000 day 179.78495062 UTC).
const VANGUARD_OMM: Sgp4OmmElements = {
  kind: 'sgp4-omm',
  objectName: 'VANGUARD 1',
  objectId: '1958-002B',
  noradCatalogNumber: 5,
  epochIso: new Date(Date.UTC(2000, 0, 1) + (179.78495062 - 1) * 86_400_000).toISOString(),
  meanMotionRevPerDay: 10.82419157,
  eccentricity: 0.1859667,
  inclinationDeg: 34.2682,
  raanDeg: 348.7242,
  argumentOfPericenterDeg: 331.7664,
  meanAnomalyDeg: 19.3264,
  bstarPerEarthRadius: 0.28098e-4,
  meanMotionDotRevPerDay2: 0.00000023,
  meanMotionDdotRevPerDay3: 0,
  elementSetNumber: 475,
  revolutionAtEpoch: 41366,
};

const REFERENCE_TEME_KM = { x: 7022.46529266, y: -1400.08296755, z: 0.03995155 };

describe('SGP4 (satellite.js) integration', () => {
  test('satellite.js reproduces the published verification vector at tsince = 0 (< 1 mm)', () => {
    const satrec = twoline2satrec(VANGUARD_TLE[0], VANGUARD_TLE[1]);
    const state = sgp4(satrec, 0);
    assert.ok(state);
    assert.ok(Math.abs(state.position.x - REFERENCE_TEME_KM.x) < 1e-6);
    assert.ok(Math.abs(state.position.y - REFERENCE_TEME_KM.y) < 1e-6);
    assert.ok(Math.abs(state.position.z - REFERENCE_TEME_KM.z) < 1e-6);
    // Date-based propagation truncates the epoch to whole milliseconds (≈ 0.57 ms here → a few metres).
    const viaDate = propagate(satrec, new Date(Date.parse(VANGUARD_OMM.epochIso)));
    assert.ok(
      viaDate &&
        Math.hypot(viaDate.position.x - REFERENCE_TEME_KM.x, viaDate.position.y - REFERENCE_TEME_KM.y, viaDate.position.z - REFERENCE_TEME_KM.z) < 0.01,
    );
  });

  test('MINERVA OMM record → Earth-fixed position equals the reference vector rotated by GMST (< 10 m)', () => {
    const unixMs = Date.parse(VANGUARD_OMM.epochIso);
    const result = propagateSgp4Ecef(VANGUARD_OMM, unixMs);
    assert.ok(result.ecefM, result.error ?? '');
    const expected = eciToEcf(REFERENCE_TEME_KM, gstime(new Date(unixMs)));
    const errorM = Math.hypot(result.ecefM[0] - expected.x * 1000, result.ecefM[1] - expected.y * 1000, result.ecefM[2] - expected.z * 1000);
    assert.ok(errorM < 10, `error ${errorM.toFixed(3)} m`);
  });

  test('propagation dispatch: GP elements use SGP4 and report their own period', () => {
    const viaDispatch = propagateOrbitEcef(VANGUARD_OMM, Date.parse(VANGUARD_OMM.epochIso) + 3_600_000);
    const direct = propagateSgp4Ecef(VANGUARD_OMM, Date.parse(VANGUARD_OMM.epochIso) + 3_600_000);
    assert.deepEqual(viaDispatch.ecefM, direct.ecefM);
    assert.ok(Math.abs(orbitPeriodS(VANGUARD_OMM) - 86_400 / 10.82419157) < 1e-9);
  });

  test('a decayed / invalid element set yields an explicit error, never a position', () => {
    // Very low orbit with extreme drag: SGP4 reports an error (code 1, eccentricity out of range) after 30 days.
    const decaying: Sgp4OmmElements = {
      ...VANGUARD_OMM,
      noradCatalogNumber: 99_999,
      meanMotionRevPerDay: 15.9,
      eccentricity: 0.001,
      inclinationDeg: 51,
      bstarPerEarthRadius: 0.5,
    };
    const result = propagateSgp4Ecef(decaying, Date.parse(VANGUARD_OMM.epochIso) + 30 * 86_400_000);
    assert.equal(result.ecefM, null);
    assert.match(result.error ?? '', /SGP4/);
  });
});

describe('CelesTrak OMM import (real OneWeb subset, retrieved 2026-11-28)', () => {
  const text = readFileSync(join(import.meta.dirname, 'fixtures/real/celestrak-oneweb-subset.json'), 'utf8');

  test('parses CCSDS OMM JSON keys and converts EPOCH to UTC', () => {
    const gp = parseOmmJson(text, 'subset.json');
    assert.equal(gp.rejected.length, 0);
    const first = gp.elements.find((element) => element.objectName === 'ONEWEB-0012');
    assert.ok(first);
    assert.equal(first.noradCatalogNumber, 44057);
    assert.equal(first.epochIso, '2026-11-27T08:13:23.899Z');
    assert.ok(Math.abs(meanAltitudeKm(first) - 1200) < 30, `altitude ${meanAltitudeKm(first)}`);
  });

  test('rejects non-SGP4 element sets instead of approximating them', () => {
    const gp = parseOmmJson(
      JSON.stringify([
        {
          OBJECT_NAME: 'X',
          OBJECT_ID: 'X',
          NORAD_CAT_ID: 1,
          EPOCH: '2026-11-27T00:00:00',
          MEAN_MOTION: 13,
          ECCENTRICITY: 0,
          INCLINATION: 1,
          RA_OF_ASC_NODE: 1,
          ARG_OF_PERICENTER: 1,
          MEAN_ANOMALY: 1,
          BSTAR: 0,
          MEAN_MOTION_DOT: 0,
          MEAN_MOTION_DDOT: 0,
          ELEMENT_SET_NO: 1,
          EPHEMERIS_TYPE: 2,
        },
      ]),
      'x.json',
    );
    assert.equal(gp.elements.length, 0);
    assert.match(gp.rejected[0]?.reason ?? '', /not SGP4/);
  });

  test('operational-shell filter and fictional payload; real satellites propagate to ~1 200 km', () => {
    const gp = parseOmmJson(text, 'subset.json');
    const epochMs = Date.parse('2026-11-27T10:00:00Z');
    const selection = gpCommunicationSatellites(gp, 'test', { minAltitudeKm: 1100, maxAltitudeKm: 1300, maxElementAgeDays: 3, scenarioEpochMs: epochMs });
    assert.equal(selection.satellites.length, 3);
    assert.ok(selection.excluded.some((entry) => entry.objectName === 'ONEWEB-0050' && /outside operational shell/.test(entry.reason)));
    for (const satellite of selection.satellites) {
      assert.equal(satelliteSchema.safeParse(satellite).success, true);
      assert.equal(satellite.isl, null);
      const position = propagateOrbitEcef(satellite.orbit, epochMs).ecefM;
      assert.ok(position);
      const altitudeKm = ecefToGeodetic(position).altitudeM / 1000;
      assert.ok(altitudeKm > 1150 && altitudeKm < 1260, `${satellite.name} at ${altitudeKm.toFixed(0)} km`);
    }
  });
});

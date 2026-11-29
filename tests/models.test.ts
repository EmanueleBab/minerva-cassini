// Analytical verification of the physical and logical models against
// closed-form reference cases. Tolerances are stated per assertion.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { DependencyCondition, GalileoAlmanacElements, KeplerianElements } from '../shared/domain.ts';
import { evaluateConditions, findSharedDependencies, validateDependencies, type ConditionFacts } from '../server/dependencies/dependencyGraph.ts';
import {
  p838PolarisationCoefficients,
  rainCoefficients,
  rainPathAttenuation,
  slantPathLengthKm,
  specificRainAttenuationDbPerKm,
} from '../server/environment/rainAttenuation.ts';
import { computeHorizonMask, terrainLineOfSight, type ElevationGrid } from '../server/environment/terrain.ts';
import { ecefToGeodetic, geodeticToEcef, lookAngles, norm, segmentClearsEarth } from '../server/orbital/frames.ts';
import { propagateGalileoAlmanacEcef, unixMsToGalileoSystemTime } from '../server/orbital/galileoAlmanac.ts';
import { orbitalPeriodS, propagateKeplerianEcef, propagateKeplerianEci, solveKeplerEquation, walkerDeltaConstellation } from '../server/orbital/kepler.ts';
import { evaluateLinkBudget, freeSpacePathLossDb } from '../server/satellite-links/linkBudget.ts';
import { DVB_S2_MODCODS, evaluateConstantModcod, selectAdaptiveModcod } from '../server/satellite-links/modcod.ts';
import { holdoverUncertaintyNs, TimingReceiverModel } from '../server/timing/timingModel.ts';

const close = (actual: number, expected: number, tolerance: number, label: string) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} not within ${tolerance} of ${expected}`);

describe('coordinate frames', () => {
  test('geodetic ↔ ECEF round trip (< 1 mm)', () => {
    for (const position of [
      { latitudeDeg: 45.0703, longitudeDeg: 7.6869, altitudeM: 240 },
      { latitudeDeg: -33.9, longitudeDeg: 151.2, altitudeM: 1_200_000 },
      { latitudeDeg: 89.9, longitudeDeg: -120, altitudeM: 10 },
    ]) {
      const back = ecefToGeodetic(geodeticToEcef(position));
      close(back.latitudeDeg, position.latitudeDeg, 1e-8, 'latitude');
      close(back.longitudeDeg, position.longitudeDeg, 1e-8, 'longitude');
      close(back.altitudeM, position.altitudeM, 1e-3, 'altitude');
    }
  });

  test('equatorial WGS84 radius', () => {
    close(norm(geodeticToEcef({ latitudeDeg: 0, longitudeDeg: 0, altitudeM: 0 })), 6_378_137, 1e-6, 'equatorial radius');
  });

  test('a point directly overhead has 90° elevation and range equal to height', () => {
    const observer = { latitudeDeg: 45, longitudeDeg: 7, altitudeM: 0 };
    const target = geodeticToEcef({ ...observer, altitudeM: 1_000_000 });
    const look = lookAngles(observer, target);
    close(look.elevationDeg, 90, 1e-6, 'elevation');
    close(look.rangeM, 1_000_000, 1e-3, 'range');
  });

  test('Earth blocks a segment through the planet', () => {
    assert.equal(segmentClearsEarth([7e6, 0, 0], [-7e6, 0, 0], 80_000), false);
    assert.equal(segmentClearsEarth([7e6, 0, 0], [7e6, 1e6, 0], 80_000), true);
  });
});

describe('orbital propagation', () => {
  const circular: KeplerianElements = {
    kind: 'keplerian',
    epochIso: '2026-11-20T10:00:00Z',
    semiMajorAxisM: 7_578_137,
    eccentricity: 0,
    inclinationDeg: 55,
    raanDeg: 30,
    argumentOfPerigeeDeg: 0,
    meanAnomalyDeg: 10,
    applyJ2: false,
  };

  test('Kepler equation solution satisfies E − e sin E = M', () => {
    for (const e of [0, 0.1, 0.5, 0.9]) {
      const eccentricAnomaly = solveKeplerEquation(1.234, e);
      close(eccentricAnomaly - e * Math.sin(eccentricAnomaly), 1.234, 1e-12, `e=${e}`);
    }
  });

  test('circular orbit keeps constant radius and returns after one period', () => {
    const epoch = Date.parse(circular.epochIso);
    const period = orbitalPeriodS(circular.semiMajorAxisM);
    close(period, 2 * Math.PI * Math.sqrt(circular.semiMajorAxisM ** 3 / 3.986004418e14), 1e-9, 'period');
    const start = propagateKeplerianEci(circular, epoch);
    for (const fraction of [0.13, 0.5, 0.77])
      close(norm(propagateKeplerianEci(circular, epoch + fraction * period * 1000)), circular.semiMajorAxisM, 1e-3, 'radius');
    const after = propagateKeplerianEci(circular, epoch + period * 1000);
    close(norm([after[0] - start[0], after[1] - start[1], after[2] - start[2]]), 0, 1e-3, 'closure');
  });

  test('geostationary orbit stays fixed over the Earth (< 0.1° over 6 h without J2)', () => {
    const geo: KeplerianElements = { ...circular, semiMajorAxisM: 42_164_170, inclinationDeg: 0, raanDeg: 0, meanAnomalyDeg: 0 };
    const epoch = Date.parse(geo.epochIso);
    const a = ecefToGeodetic(propagateKeplerianEcef(geo, epoch));
    const b = ecefToGeodetic(propagateKeplerianEcef(geo, epoch + 6 * 3_600_000));
    close(b.longitudeDeg, a.longitudeDeg, 0.1, 'GEO longitude drift');
  });

  test('Walker pattern spacing', () => {
    const members = walkerDeltaConstellation({
      idPrefix: 'W',
      totalSatellites: 24,
      planes: 3,
      phasing: 1,
      altitudeM: 1e6,
      inclinationDeg: 56,
      epochIso: circular.epochIso,
      raanOffsetDeg: 0,
    });
    assert.equal(members.length, 24);
    assert.deepEqual([...new Set(members.map((member) => member.elements.raanDeg))], [0, 120, 240]);
  });

  test('Galileo almanac propagation gives the nominal orbit radius (±1 km for zero corrections)', () => {
    const almanac: GalileoAlmanacElements = {
      kind: 'galileo-almanac',
      svid: 1,
      deltaSqrtSemiMajorAxisSqrtM: 0,
      eccentricity: 0,
      deltaInclinationSemicircles: 0,
      rightAscensionSemicircles: 0,
      rateOfRightAscensionSemicirclesPerS: 0,
      argumentOfPerigeeSemicircles: 0,
      meanAnomalySemicircles: 0,
      referenceTimeS: 0,
      referenceWeekModulo4: 0,
      e1bHealthStatus: 0,
    };
    const unixMs = Date.parse('2026-11-20T10:00:00Z');
    close(norm(propagateGalileoAlmanacEcef(almanac, unixMs)), 29_600_000, 1000, 'almanac radius');
    const gst = unixMsToGalileoSystemTime(unixMs);
    assert.ok(gst.week > 1300 && gst.secondsOfWeek >= 0 && gst.secondsOfWeek < 604_800);
  });
});

describe('link budget and MODCOD', () => {
  test('free-space path loss reference: 36 000 km at 12 GHz ≈ 205.16 dB', () => {
    close(freeSpacePathLossDb(36_000_000, 12), 205.16, 0.02, 'FSPL');
  });

  test('adaptive MODCOD picks the highest feasible mode and capacity follows symbol rate', () => {
    const high = selectAdaptiveModcod(20);
    assert.equal(high.modcod?.id, '32APSK 9/10');
    const low = selectAdaptiveModcod(0.5);
    assert.equal(low.modcod?.id, 'QPSK 1/3', 'QPSK 2/5 needs −0.30 + 1 dB = 0.70 dB');
    assert.equal(selectAdaptiveModcod(-5).modcod, null);
    assert.equal(evaluateConstantModcod(6, '8PSK 3/4').modcod, null);
  });

  test('rain attenuation reduces capacity of the same geometry', () => {
    const base = {
      rangeM: 1_500_000,
      frequencyGHz: 20,
      transmitterEirpDbw: 42,
      receiverGOverTDbPerK: 4,
      symbolRateBaud: 500_000,
      adaptation: 'ACM' as const,
      ccmModcodId: null,
    };
    const clear = evaluateLinkBudget({ ...base, rainAttenuationDb: 0 });
    const rain = evaluateLinkBudget({ ...base, rainAttenuationDb: 30 });
    close(clear.esN0Db - rain.esN0Db, 30, 1e-9, 'Es/N0 drop equals attenuation');
    assert.ok(rain.capacityBitsPerSecond < clear.capacityBitsPerSecond);
  });
});

// Rows of ITU-R P.838-3 Table 5 (frequency GHz, kH, αH, kV, αV), transcribed from the
// official PDF; used as the oracle for the regression equations (2)/(3).
const P838_TABLE_5_ROWS: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [1, 0.0000259, 0.9691, 0.0000308, 0.8592],
  [4, 0.0001071, 1.6009, 0.0002461, 1.2476],
  [10, 0.01217, 1.2571, 0.01129, 1.2156],
  [12, 0.02386, 1.1825, 0.02455, 1.1216],
  [14, 0.03738, 1.1396, 0.04126, 1.0646],
  [20, 0.09164, 1.0568, 0.09611, 0.9847],
  [30, 0.2403, 0.9485, 0.2291, 0.9129],
  [100, 1.3671, 0.6815, 1.368, 0.6765],
  [700, 1.4654, 0.6284, 1.4622, 0.6315],
];

describe('ITU-R rain model (P.838-3 regression)', () => {
  test('equations (2)/(3) with Tables 1–4 reproduce official Table 5 rows within 0.12 %', () => {
    for (const [frequency, kH, alphaH, kV, alphaV] of P838_TABLE_5_ROWS) {
      const c = p838PolarisationCoefficients(frequency);
      for (const [name, value, expected] of [
        ['kH', c.kH, kH],
        ['αH', c.alphaH, alphaH],
        ['kV', c.kV, kV],
        ['αV', c.alphaV, alphaV],
      ] as const) {
        assert.ok(Math.abs(value / expected - 1) < 1.2e-3, `${name}(${frequency} GHz) = ${value}, table ${expected}`);
      }
    }
  });

  test('circular polarisation coefficients combine H and V per P.838-3 eq. (4)/(5)', () => {
    const c = p838PolarisationCoefficients(20);
    const { k, alpha } = rainCoefficients(20, 40, 45);
    close(k, (c.kH + c.kV) / 2, 1e-12, 'k');
    close(alpha, (c.kH * c.alphaH + c.kV * c.alphaV) / (c.kH + c.kV), 1e-12, 'alpha');
    close(k, (0.09164 + 0.09611) / 2, 1e-4, 'k vs Table 5');
  });

  test('specific attenuation at 20 GHz, 10 mm/h ≈ 0.983 dB/km', () => {
    close(specificRainAttenuationDbPerKm(20, 10, 40), 0.9828, 0.001, 'γR');
    assert.equal(specificRainAttenuationDbPerKm(20, 0, 40), 0);
  });

  test('slant path and total path attenuation', () => {
    close(slantPathLengthKm(3, 0.24, 30), 5.52, 1e-9, 'Ls');
    const result = rainPathAttenuation(12, 25, 30, 3, 0.24);
    close(result.pathAttenuationDb, result.specificAttenuationDbPerKm * result.slantPathKm, 1e-12, 'A = γ·L');
    assert.ok(rainCoefficients(14, 30, 45).k > 0, 'any frequency in 1–1 000 GHz is supported');
    assert.throws(() => rainCoefficients(0.5, 30, 45), /1–1 000 GHz/);
  });
});

describe('DVB-S2 MODCOD table (ETSI EN 302 307-1 V1.4.1 Table 13)', () => {
  test('all 28 normal-frame MODCODs with official efficiency and threshold', () => {
    assert.equal(DVB_S2_MODCODS.length, 28);
    const pick = (id: string) => DVB_S2_MODCODS.find((modcod) => modcod.id === id);
    assert.deepEqual(pick('16APSK 5/6'), { id: '16APSK 5/6', spectralEfficiencyBitsPerSymbol: 3.300184, idealEsN0ThresholdDb: 11.61 });
    assert.deepEqual(pick('QPSK 1/4'), { id: 'QPSK 1/4', spectralEfficiencyBitsPerSymbol: 0.490243, idealEsN0ThresholdDb: -2.35 });
    assert.deepEqual(pick('32APSK 9/10'), { id: '32APSK 9/10', spectralEfficiencyBitsPerSymbol: 4.453027, idealEsN0ThresholdDb: 16.05 });
  });

  test('ACM picks the most efficient feasible MODCOD although thresholds are not monotonic', () => {
    // 6.6 dB with the 1 dB margin: 8PSK 3/5 (5.50 → 6.50) is feasible, QPSK 9/10 (6.42 → 7.42) is not;
    // QPSK 5/6 (5.18) is feasible but less efficient than 8PSK 3/5.
    assert.equal(selectAdaptiveModcod(6.6).modcod?.id, '8PSK 3/5');
  });
});

describe('terrain', () => {
  const flatWithRidge = (): ElevationGrid => {
    const columns = 80;
    const rows = 80;
    const heights = new Float64Array(columns * rows).fill(200);
    // A 3 000 m ridge ~5 km north of the station.
    for (let column = 0; column < columns; column++) heights[45 * columns + column] = 3000;
    return { sourceId: 'synthetic-test-grid', minLongitudeDeg: 7.3, minLatitudeDeg: 44.8, stepDeg: 0.01, columns, rows, heightsM: heights };
  };
  const station = { latitudeDeg: 45.2, longitudeDeg: 7.7, altitudeM: 200 };

  test('ridge obstructs low northern elevations but not southern ones', () => {
    const grid = flatWithRidge();
    assert.equal(terrainLineOfSight(grid, station, 0, 10, 10_000).verdict, 'obstructed');
    assert.equal(terrainLineOfSight(grid, station, 180, 10, 10_000).verdict, 'clear');
  });

  test('missing terrain is unknown, never clear', () => {
    assert.equal(terrainLineOfSight(null, station, 0, 45).verdict, 'unknown');
    const grid = flatWithRidge();
    assert.equal(terrainLineOfSight(grid, { ...station, latitudeDeg: 45.55 }, 0, 10, 20_000).verdict, 'unknown');
    assert.ok(computeHorizonMask(null, station).every((value) => value === null));
  });
});

describe('dependency graph', () => {
  const conditions: DependencyCondition[] = [
    { id: 'power', name: '', kind: { type: 'sitePower', siteId: 's' } },
    { id: 'gw-a', name: '', kind: { type: 'nodeOperational', nodeId: 'A' } },
    { id: 'gw-b', name: '', kind: { type: 'nodeOperational', nodeId: 'B' } },
    { id: 'path-a', name: '', kind: { type: 'composite', allOf: ['gw-a', 'power'], anyOf: [] } },
    { id: 'path-b', name: '', kind: { type: 'composite', allOf: ['gw-b', 'power'], anyOf: [] } },
    { id: 'service', name: '', kind: { type: 'composite', allOf: [], anyOf: [['path-a', 'path-b']] } },
    { id: 'timing', name: '', kind: { type: 'timingAcceptable', receiverId: 'rx', maxUncertaintyNs: 1000 } },
  ];
  const facts = (overrides: Partial<ConditionFacts> = {}): ConditionFacts => ({
    nodeOperational: () => true,
    terrestrialLinkUp: () => true,
    timingUncertaintyNs: () => 10,
    identityTrusted: () => true,
    sitePowered: () => true,
    ...overrides,
  });

  test('alternatives tolerate a single failure; shared dependency defeats both', () => {
    assert.equal(evaluateConditions(conditions, facts({ nodeOperational: (id) => id !== 'A' })).get('service')?.satisfied, true);
    assert.equal(evaluateConditions(conditions, facts({ sitePowered: () => false })).get('service')?.satisfied, false);
    assert.deepEqual(findSharedDependencies(conditions)[0]?.sharedLeafIds, ['power']);
  });

  test('unknown evidence propagates as unknown, not as satisfied', () => {
    assert.equal(evaluateConditions(conditions, facts({ timingUncertaintyNs: () => null })).get('timing')?.satisfied, null);
  });

  test('cycles are reported', () => {
    const cyclic: DependencyCondition[] = [
      { id: 'x', name: '', kind: { type: 'composite', allOf: ['y'], anyOf: [] } },
      { id: 'y', name: '', kind: { type: 'composite', allOf: ['x'], anyOf: [] } },
    ];
    assert.match(validateDependencies(cyclic).join(), /cycle/);
    assert.equal(evaluateConditions(cyclic, facts()).get('x')?.satisfied, null);
  });
});

describe('timing holdover', () => {
  const oscillator = { name: 'test', fractionalFrequencyOffset: 8e-9, agingPerSecond: 1e-12 };
  test('analytical holdover growth', () => {
    close(holdoverUncertaintyNs(30, 100, oscillator), 30 + 800 + 5, 1e-9, 'u(100 s)');
  });

  test('holdover starts on loss of the selected reference and ends on recovery', () => {
    const model = new TimingReceiverModel({
      id: 'rx',
      name: '',
      nodeId: 'n',
      galileoElevationMaskDeg: 10,
      minimumGalileoSatellites: 4,
      oscillator,
      osnmaEnabled: false,
      references: [{ id: 'gnss', name: '', kind: 'gnss-galileo', priority: 1, lockedUncertaintyNs: 30, requiresConditionId: null, enabled: true }],
    });
    assert.equal(model.update(0, [{ id: 'gnss', available: true, reason: '' }]).mode, 'locked');
    const lost = model.update(1000, [{ id: 'gnss', available: false, reason: 'any cause' }]);
    assert.equal(lost.mode, 'holdover');
    assert.equal(lost.holdoverStartedAtMs, 1000);
    close(model.update(101_000, [{ id: 'gnss', available: false, reason: '' }]).estimatedUncertaintyNs ?? 0, 835, 1e-9, 'uncertainty after 100 s');
    assert.equal(model.update(102_000, [{ id: 'gnss', available: true, reason: '' }]).mode, 'locked');
  });
});

// Tests on REAL official data. Fixtures in tests/fixtures/real/ are verbatim
// copies or excerpts of files retrieved on 2026-11-28 (see the README there).
// Tests that need the full data/ directory (fetched with scripts/fetch-data.ts)
// are skipped with an explicit reason when it is absent.

import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { loadDatasets, officialGalileoHealthAt } from '../server/data/datasets.ts';
import { parseGscConstellationHtml } from '../server/data/gscStatus.ts';
import { naguUnavailabilityWindows, parseNaguText } from '../server/data/nagu.ts';
import { parseEra5TimeseriesCsv } from '../server/environment/precipitation.ts';
import { computeHorizonMask, sampleHeightM } from '../server/environment/terrain.ts';
import { ecefToGeodetic } from '../server/orbital/frames.ts';
import { parseGalileoAlmanacXml, propagateGalileoAlmanacEcef } from '../server/orbital/galileoAlmanac.ts';
import { createDefaultScenario } from '../server/scenarios/defaultScenario.ts';
import { SimulationEngine } from '../server/simulation/engine.ts';
import { parseCompactRinexObservations } from '../server/timing/rinex.ts';

const fixtures = join(import.meta.dirname, 'fixtures/real');
const read = (name: string) => readFileSync(join(fixtures, name), 'utf8');
const realDataDirectory = join(import.meta.dirname, '../data');
const fullDataSkip = existsSync(join(realDataDirectory, 'copernicus/dem-UT-TURIN.xyz')) ? false : 'data/ not populated (run node scripts/fetch-data.ts)';

describe('GSC Galileo almanac (2026-11-27 issue)', () => {
  const almanac = parseGalileoAlmanacXml(read('gsc-almanac-2026-11-27.xml'));

  test('real XML layout: 28 SV, SVID with leading zero, statusE1B under svINavSignalStatus', () => {
    assert.equal(almanac.issueDate, '2026-11-27T09:59:59.0Z');
    assert.equal(almanac.almanacs.length, 28);
    const e02 = almanac.almanacs.find((entry) => entry.svid === 2);
    assert.ok(e02);
    assert.equal(e02.deltaSqrtSemiMajorAxisSqrtM, 0.02734375);
    assert.equal(e02.referenceTimeS, 466800);
    assert.equal(e02.referenceWeekModulo4, 2);
    assert.equal(e02.e1bHealthStatus, 0);
  });

  test('semicircle units: |Ω̇| matches J2 nodal regression for a 29 600 km, 56° orbit (±10 %)', () => {
    const e02 = almanac.almanacs.find((entry) => entry.svid === 2);
    assert.ok(e02);
    const n = Math.sqrt(3.986004418e14 / 29_600_000 ** 3);
    const expectedRadPerS = -1.5 * n * 1.08263e-3 * (6_378_137 / 29_600_000) ** 2 * Math.cos((56 * Math.PI) / 180);
    const ratio = (e02.rateOfRightAscensionSemicirclesPerS * Math.PI) / expectedRadPerS;
    assert.ok(ratio > 0.9 && ratio < 1.1, `ratio ${ratio}`);
  });

  test('every satellite propagates to the Galileo MEO radius at the scenario epoch', () => {
    for (const entry of almanac.almanacs) {
      const position = propagateGalileoAlmanacEcef(entry, Date.parse('2026-11-27T10:00:00Z'));
      const altitudeKm = ecefToGeodetic(position).altitudeM / 1000;
      assert.ok(altitudeKm > 22_900 && altitudeKm < 23_500, `E${entry.svid} at ${altitudeKm.toFixed(0)} km`);
    }
  });
});

describe('GSC constellation status and NAGU notices', () => {
  test('constellation table parses 32 satellites with names, clocks and active NAGUs', () => {
    const rows = parseGscConstellationHtml(read('constellation-information-table.html'));
    assert.equal(rows.length, 32);
    const e09 = rows.find((row) => row.svid === 9);
    assert.deepEqual(e09 && { name: e09.satelliteName, status: e09.status, nagu: e09.activeNagu }, { name: 'GSAT0209', status: 'NOT USABLE', nagu: '2026048' });
    assert.equal(rows.filter((row) => row.status === 'USABLE').length, 27);
  });

  const rows = parseGscConstellationHtml(read('constellation-information-table.html'));
  const svidByName = new Map(rows.map((row) => [row.satelliteName, row.svid]));
  const notices = readdirSync(join(fixtures, 'nagu')).map((name) => parseNaguText(read(`nagu/${name}`), svidByName));

  test('official NAGU text: fields, SVID resolution through GSAT names, system-wide notices', () => {
    const n2026048 = notices.find((notice) => notice.noticeId === '2026048');
    assert.deepEqual(n2026048 && [n2026048.type, n2026048.svids, n2026048.startIso, n2026048.endIso, n2026048.effect], [
      'UNP_UNUFN',
      [9],
      '2026-11-17T14:01:00.000Z',
      null,
      'unavailable',
    ]);
    const n2021008 = notices.find((notice) => notice.noticeId === '2021008');
    assert.deepEqual(n2021008?.svids, [14, 18], 'GSAT0201/GSAT0202 resolved via the constellation table');
    assert.equal(notices.find((notice) => notice.noticeId === '2026045')?.effect, 'system-service', 'OSNMA outage does not change OS eligibility');
    assert.deepEqual(notices.find((notice) => notice.noticeId === '2016063')?.satellites, ['ALL']);
    assert.ok(notices.every((notice) => notice.unresolved.length === 0));
  });

  test('windows: END DATE amendment and USABLE notice close the 2026-09 GSAT0234 outage', () => {
    const windows = naguUnavailabilityWindows(notices).filter((window) => window.svid === 32);
    assert.equal(windows.length, 1);
    assert.equal(new Date(windows[0]?.startMs ?? 0).toISOString(), '2026-09-02T05:54:00.000Z');
    assert.equal(new Date(windows[0]?.endMs ?? 0).toISOString(), '2026-09-12T05:20:00.000Z');
    assert.equal(windows[0]?.endSource, 'amending notice');
    const e09 = naguUnavailabilityWindows(notices).find((window) => window.svid === 9);
    assert.equal(e09?.endMs, Number.POSITIVE_INFINITY);
  });

  test('official health at the scenario epoch: E01, E09, E14, E18, E22 unhealthy; status snapshot is not projected before an outage began', () => {
    const directory = mkdtempSync(join(tmpdir(), 'minerva-real-'));
    mkdirSync(join(directory, 'galileo'), { recursive: true });
    cpSync(join(fixtures, 'constellation-status.json'), join(directory, 'galileo/constellation-status.json'));
    cpSync(join(fixtures, 'constellation-status.json.meta.json'), join(directory, 'galileo/constellation-status.json.meta.json'));
    cpSync(join(fixtures, 'nagu'), join(directory, 'galileo/nagu'), { recursive: true });
    const datasets = loadDatasets(directory, []);
    const unhealthy = (iso: string) =>
      [...(officialGalileoHealthAt(datasets, Date.parse(iso)) ?? new Map<number, boolean>())]
        .filter(([, healthy]) => !healthy)
        .map(([svid]) => svid)
        .sort((a, b) => a - b);
    assert.deepEqual(unhealthy('2026-11-27T10:00:00Z'), [1, 9, 14, 18, 22]);
    assert.deepEqual(unhealthy('2026-11-22T10:00:00Z'), [1, 9, 14, 18, 22], 'E09 outage began 2026-11-17');
    assert.equal(officialGalileoHealthAt(datasets, Date.parse('2026-11-10T00:00:00Z')), null, 'status retrieved 2026-11-28 is not valid 18 days earlier');
  });
});

describe('EPN TORI00ITA Compact RINEX 3 (2026-331)', () => {
  const observations = parseCompactRinexObservations(read('TORI00ITA_R_20263310000_first20epochs.crx'));
  const expected = JSON.parse(read('TORI00ITA_first20epochs.expected.json')) as Array<{ epochGps: string; galileo: number[] }>;

  test('header and epoch times (GPS → UTC −18 s)', () => {
    assert.equal(observations.markerName, 'TORI');
    assert.equal(observations.timeSystem, 'GPS');
    assert.equal(observations.intervalS, 30);
    assert.equal(observations.epochs.length, 20);
    assert.equal(new Date(observations.epochs[0]?.utcMs ?? 0).toISOString(), '2026-11-26T23:59:42.000Z');
  });

  test('Galileo satellite lists match an independently decompressed RINEX of the same file', () => {
    observations.epochs.forEach((epoch, index) =>
      assert.deepEqual(
        [...epoch.svids].sort((a, b) => a - b),
        expected[index]?.galileo,
        `epoch ${index}`,
      ),
    );
  });
});

describe('Copernicus DEM GLO-30 (full data/ directory)', () => {
  test('site heights and horizon masks are real and complete', { skip: fullDataSkip }, () => {
    const datasets = loadDatasets(realDataDirectory, ['UT-TURIN', 'GW-A', 'GW-B']);
    const scenario = createDefaultScenario(datasets);
    for (const node of scenario.groundNodes.filter((candidate) => candidate.interfaces.length > 0)) {
      const grid = datasets.elevationBySite.get(node.id);
      assert.ok(grid, node.id);
      const ground = sampleHeightM(grid, node.position.latitudeDeg, node.position.longitudeDeg);
      assert.ok(ground !== null && Math.abs(node.position.altitudeM - 10 - ground) < 15, `${node.id}: DEM ${ground} vs configured ${node.position.altitudeM}`);
      const mask = computeHorizonMask(grid, node.position);
      assert.equal(mask.filter((value) => value === null).length, 0, `${node.id} has no unknown azimuths`);
    }
  });
});

describe('Copernicus C3S ERA5 time series (UT-TURIN, 2026-11-21/22)', () => {
  const series = parseEra5TimeseriesCsv(read('era5-UT-TURIN-2026-11-21_22.csv'), 'UT-TURIN', 'copernicus-era5-UT-TURIN');

  test('real CDS CSV layout: valid_time, tp, latitude, longitude; 48 hourly samples on the 0.25° grid', () => {
    assert.equal(series.samples.length, 48);
    assert.equal(series.provenance, 'Official');
    assert.equal(series.accumulationIntervalS, 3600);
    assert.ok(read('era5-UT-TURIN-2026-11-21_22.csv').startsWith('valid_time,tp,latitude,longitude'));
  });

  test('tp (m per hour) → mean rate: 0.97 mm/h over 09–10 UTC on 2026-11-22, dry on 2026-11-21', () => {
    const tenUtc = series.samples.find((sample) => sample.timeIso === '2026-11-22T10:00:00.000Z');
    assert.ok(tenUtc && Math.abs(tenUtc.meanRateMmPerHour - 0.97) < 0.01, `rate ${tenUtc?.meanRateMmPerHour}`);
    assert.ok(series.samples.filter((sample) => sample.timeIso.startsWith('2026-11-21')).every((sample) => sample.meanRateMmPerHour === 0));
  });
});

describe('engine on real data (full data/ directory)', () => {
  test('official ERA5 precipitation replaces the synthetic rain cell at every radio site', { skip: fullDataSkip }, () => {
    const datasets = loadDatasets(realDataDirectory, ['UT-TURIN', 'GW-A', 'GW-B']);
    const scenario = createDefaultScenario(datasets);
    assert.deepEqual(scenario.environment.precipitation.map((entry) => `${entry.siteNodeId}:${entry.provenance}`).sort(), [
      'GW-A:Official',
      'GW-B:Official',
      'UT-TURIN:Official',
    ]);
    const engine = new SimulationEngine(scenario, { datasets });
    engine.runUntil(10_000);
    const terminal = engine.currentLinks().find((link) => link.kind === 'ground-satellite' && link.nodeAId === 'UT-TURIN' && link.active);
    assert.ok(terminal && (terminal.reverse.rainRateMmPerHour ?? 0) > 0.9, `Turin rain ${terminal?.reverse.rainRateMmPerHour}`);
    assert.ok((terminal.reverse.rainAttenuationDb ?? 0) > 0 && (terminal.reverse.rainAttenuationDb ?? 0) < 3);
  });

  test('official almanac, status, NAGU and recorded TORI observations drive timing; terrain evidence known', { skip: fullDataSkip }, () => {
    const datasets = loadDatasets(realDataDirectory, ['UT-TURIN', 'GW-A', 'GW-B']);
    const scenario = createDefaultScenario(datasets);
    const navigation = scenario.satellites.filter((satellite) => satellite.role === 'navigation');
    assert.ok(navigation.every((satellite) => satellite.provenance === 'Official' && satellite.orbit.kind === 'galileo-almanac'));
    const engine = new SimulationEngine(scenario, { datasets });
    engine.runUntil(60_000);
    const timing = engine.timing()[0];
    assert.ok(timing);
    assert.equal(timing.galileo.observationSource, 'recorded');
    assert.equal(timing.galileo.statusEvidence, 'official');
    assert.ok(!timing.galileo.eligibleSatelliteIds.includes('GAL-E09'), 'E09 unavailable per NAGU 2026048');
    assert.ok(timing.galileo.observedSatelliteIds.length >= 4, `observed ${timing.galileo.observedSatelliteIds.join(',')}`);
    assert.equal(timing.mode, 'locked');
    const terminalLinks = engine.currentLinks().filter((link) => link.kind === 'ground-satellite' && link.nodeAId === 'UT-TURIN');
    assert.ok(terminalLinks.length > 0 && terminalLinks.every((link) => link.terrainEvidence !== 'unknown'));
  });
});

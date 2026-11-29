// Importer tests. The inputs below are small SYNTHETIC fixtures written in the
// documented file formats; they are test inputs only and are never loaded by
// the application as official data.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { loadDatasets } from '../server/data/datasets.ts';
import { lookupPrecipitation, parseEra5TimeseriesCsv } from '../server/environment/precipitation.ts';
import { parseGalileoAlmanacXml } from '../server/orbital/galileoAlmanac.ts';
import { createDefaultScenario } from '../server/scenarios/defaultScenario.ts';
import { SimulationEngine } from '../server/simulation/engine.ts';
import { parseRinexObservations, recordedSvidsAt } from '../server/timing/rinex.ts';

const SYNTHETIC_ALMANAC = `<?xml version="1.0"?>
<signal_data><header><GAL-header><issueDate>2026-11-19T00:00:00</issueDate></GAL-header></header>
<body><Almanacs>
<svAlmanac><SVID>3</SVID><almanac><aSqRoot>0.0234</aSqRoot><ecc>0.0002</ecc><deltai>-0.0047</deltai><omega0>0.25</omega0><omegaDot>-1.8e-9</omegaDot><w>0.1</w><m0>-0.5</m0><af0>0</af0><af1>0</af1><iod>1</iod><t0a>432000</t0a><wna>2</wna><statusE1B>0</statusE1B></almanac></svAlmanac>
<svAlmanac><SVID>5</SVID><almanac><aSqRoot>0.0115</aSqRoot><ecc>0.0001</ecc><deltai>0.0012</deltai><omega0>-0.75</omega0><omegaDot>-1.8e-9</omegaDot><w>0.3</w><m0>0.8</m0><af0>0</af0><af1>0</af1><iod>1</iod><t0a>432000</t0a><wna>2</wna><statusE1B>0</statusE1B></almanac></svAlmanac>
</Almanacs></body></signal_data>`;

const SYNTHETIC_RINEX = [
  '     3.04           OBSERVATION DATA    M                   RINEX VERSION / TYPE',
  'TEST                                                        MARKER NAME',
  '    30.000                                                  INTERVAL',
  '  2026    11    20    10     0    0.0000000     GPS         TIME OF FIRST OBS',
  '                                                            END OF HEADER',
  '> 2026 11 20 10 00 18.0000000  0  3',
  'E03  23456789.123',
  'E05  21456789.123',
  'G12  20456789.123',
  '> 2026 11 20 10 00 48.0000000  0  1',
  'E05  21456789.123',
].join('\n');

describe('importers (synthetic format fixtures)', () => {
  test('Galileo almanac XML parses into ICD fields', () => {
    const parsed = parseGalileoAlmanacXml(SYNTHETIC_ALMANAC);
    assert.equal(parsed.almanacs.length, 2);
    assert.equal(parsed.almanacs[0]?.svid, 3);
    assert.equal(parsed.almanacs[0]?.referenceWeekModulo4, 2);
    assert.throws(() => parseGalileoAlmanacXml('<x/>'), /No <svAlmanac>/);
  });

  test('RINEX epochs convert GPS time to UTC and keep only Galileo satellites', () => {
    const observations = parseRinexObservations(SYNTHETIC_RINEX);
    assert.equal(observations.epochs.length, 2);
    assert.equal(new Date(observations.epochs[0]?.utcMs ?? 0).toISOString(), '2026-11-20T10:00:00.000Z');
    assert.deepEqual([...(observations.epochs[0]?.svids ?? [])], [3, 5]);
    assert.deepEqual([...(recordedSvidsAt(observations, Date.parse('2026-11-20T10:00:30Z'), 15_000) ?? [])], [5]);
    assert.equal(recordedSvidsAt(observations, Date.parse('2026-11-20T12:00:00Z'), 15_000), null);
  });

  test('ERA5 time series: tp metres per hour → mean rate; lookups respect the accumulation interval', () => {
    const series = parseEra5TimeseriesCsv(
      'valid_time,latitude,longitude,tp\n2026-11-20 10:00:00,45.0,7.75,0.0042\n2026-11-20 11:00:00,45.0,7.75,0.0\n',
      'GW-A',
      'test',
    );
    assert.equal(series.samples[0]?.meanRateMmPerHour, 4.2);
    const environment = {
      enabled: true,
      rainHeightKm: 3,
      representativeRateFactor: 2,
      precipitation: [series],
      cloudLiquidWater: [],
      scintillation: { timePercent: 1, sites: [] },
    };
    assert.equal(lookupPrecipitation(environment, 'GW-A', Date.parse('2026-11-20T09:30:00Z'))?.representativeRateMmPerHour, 8.4);
    assert.equal(lookupPrecipitation(environment, 'GW-A', Date.parse('2026-11-20T12:30:00Z')), null);
    assert.throws(() => parseEra5TimeseriesCsv('time,t2m\n2026-01-01,1', 'x', 'y'), /tp/);
  });
});

describe('dataset loading and integration', () => {
  test('missing datasets are reported Missing (including CelesTrak GP, now a supported SGP4 import)', () => {
    const datasets = loadDatasets(mkdtempSync(join(tmpdir(), 'minerva-empty-')), ['GW-A']);
    assert.ok(datasets.descriptors.length >= 8);
    assert.ok(datasets.descriptors.every((descriptor) => descriptor.status === 'Missing'));
    assert.equal(datasets.descriptors.find((descriptor) => descriptor.id === 'celestrak-gp')?.consumingModel.includes('SGP4'), true);
    assert.equal(datasets.gp, null);
  });

  test('loaded almanac replaces synthetic navigation geometry; loaded precipitation replaces synthetic weather', () => {
    const directory = mkdtempSync(join(tmpdir(), 'minerva-data-'));
    mkdirSync(join(directory, 'galileo'), { recursive: true });
    mkdirSync(join(directory, 'copernicus'), { recursive: true });
    writeFileSync(join(directory, 'galileo/almanac.xml'), SYNTHETIC_ALMANAC);
    // Synthetic ERA5-format rows covering the scenario epoch (2026-11-22T09:00Z).
    writeFileSync(join(directory, 'copernicus/era5-GW-A.csv'), 'valid_time,tp\n2026-11-22T09:00:00Z,0.05\n2026-11-22T10:00:00Z,0.05\n');
    const datasets = loadDatasets(directory, ['GW-A']);
    const scenario = createDefaultScenario(datasets);
    const navigation = scenario.satellites.filter((satellite) => satellite.role === 'navigation');
    assert.equal(navigation.length, 2);
    assert.ok(navigation.every((satellite) => satellite.orbit.kind === 'galileo-almanac'));
    assert.equal(scenario.environment.precipitation.find((series) => series.siteNodeId === 'GW-A')?.sourceId, 'copernicus-era5-GW-A');
    const engine = new SimulationEngine(scenario, { datasets });
    engine.runUntil(30_000);
    const gatewayLink = engine.currentLinks().find((link) => link.nodeAId === 'GW-A' && link.kind === 'ground-satellite');
    assert.ok((gatewayLink?.reverse.rainRateMmPerHour ?? 0) === 50, 'ERA5 tp 0.05 m/h → 50 mm/h drives the link model');
  });

  test('catalogue integrity: published SHA-256 matches genuine bytes and rejects a modified fixture', () => {
    const directory = mkdtempSync(join(tmpdir(), 'minerva-cat-'));
    const catalogue = join(directory, 'copernicus/catalogue');
    mkdirSync(catalogue, { recursive: true });
    const content = Buffer.from('id,name\n1,synthetic-test-row\n');
    writeFileSync(join(catalogue, 'test.csv'), content);
    writeFileSync(join(catalogue, 'test.csv.sha256'), `${createHash('sha256').update(content).digest('hex')}  test.csv\n`);
    assert.equal(loadDatasets(directory, []).catalogue?.matches, true);
    writeFileSync(join(catalogue, 'test.csv'), Buffer.concat([content, Buffer.from('x')]));
    assert.equal(loadDatasets(directory, []).catalogue?.matches, false);
  });
});

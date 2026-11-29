// World-scale scenario: real site coordinates, real OneWeb orbits (CelesTrak GP subset fixture) with the
// fictional optical ISL mesh, intercontinental routing through the same engine, and world variants.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { buildVariants } from '../server/assessments/runner.ts';
import { parseOmmJson } from '../server/data/celestrak.ts';
import { emptyDatasets, type LoadedDatasets } from '../server/data/datasets.ts';
import { scenarioReferenceErrors } from '../server/scenarios/editor.ts';
import { createWorldScenario, KOUROU_STORM, WORLD_SITES, withFictionalIsl, withStormCell } from '../server/scenarios/worldScenario.ts';
import { SimulationEngine } from '../server/simulation/engine.ts';
import { scenarioSchema } from '../shared/schemas.ts';

const realData = join(import.meta.dirname, '..', 'data/orbital/celestrak-oneweb.json');
let full: LoadedDatasets | null = null;
try {
  full = { ...emptyDatasets(), gp: parseOmmJson(readFileSync(realData, 'utf8'), 'celestrak-oneweb.json') };
} catch {
  full = null;
}
const skip = full === null ? 'data/orbital/celestrak-oneweb.json not present (npm run fetch-data)' : false;

describe('world-scale scenario', () => {
  test('the eleven sites carry their published coordinates and a source each', () => {
    assert.equal(WORLD_SITES.length, 11);
    const redu = WORLD_SITES.find((site) => site.id === 'REDU');
    assert.deepEqual([redu?.latitudeDeg, redu?.longitudeDeg, redu?.altitudeM], [50.001889, 5.146656, 387]);
    assert.ok(WORLD_SITES.every((site) => site.source.startsWith('https://')));
    assert.ok(WORLD_SITES.some((site) => site.latitudeDeg < -30) && WORLD_SITES.some((site) => site.latitudeDeg > 75), 'spans both hemispheres');
  });

  test('without real orbits the world scenario refuses to build instead of inventing a constellation', () => {
    assert.throws(() => createWorldScenario(emptyDatasets()), /CelesTrak GP/);
  });

  test('validates, has no dangling references and gives every real satellite a symmetric fictional ISL mesh', { skip }, () => {
    const scenario = createWorldScenario(full as LoadedDatasets);
    assert.equal(scenarioSchema.safeParse(scenario).success, true);
    assert.deepEqual(scenarioReferenceErrors(scenario), []);
    const comms = scenario.satellites.filter((satellite) => satellite.role === 'communication');
    assert.ok(comms.length > 500, `${comms.length} real satellites`);
    assert.ok(comms.every((satellite) => satellite.provenance === 'Official'));
    const neighbours = new Map(comms.map((satellite) => [satellite.id, new Set(satellite.isl?.neighbourSatelliteIds ?? [])]));
    for (const [id, set] of neighbours) for (const other of set) assert.ok(neighbours.get(other)?.has(id), `${id} ↔ ${other} symmetric`);
    assert.deepEqual(withFictionalIsl([], scenario.epochIso), []);
  });

  test('New Norcia telemetry reaches Darmstadt across the inter-satellite mesh', { skip }, () => {
    const datasets = full as LoadedDatasets;
    const engine = new SimulationEngine(createWorldScenario(datasets), { datasets });
    engine.runUntil(30_000);
    const delivered = engine.allMessages().find((message) => message.serviceId === 'SVC-NNO-TM' && message.status === 'accepted');
    const route = delivered?.attempts.at(-1)?.routeLinkIds ?? [];
    assert.ok(route[0]?.startsWith('sl:NEWNORCIA:'), route[0]);
    assert.ok(route.filter((id) => id.startsWith('isl:')).length >= 5, `${route.length} hops`);
    assert.ok(route.at(-1)?.startsWith('TL-'), 'last hop is European fibre');
  });

  test('the Kourou storm cell is labelled Synthetic, keeps the ERA5 value outside its window and peaks inside it', () => {
    const era5 = {
      siteNodeId: 'KOUROU',
      sourceId: 'copernicus-era5-KOUROU',
      provenance: 'Official' as const,
      accumulationIntervalS: 3600,
      samples: [{ timeIso: '2026-11-22T10:00:00.000Z', meanRateMmPerHour: 0.4 }],
    };
    const series = withStormCell(era5, '2026-11-22T09:00:00.000Z');
    assert.equal(series.provenance, 'Synthetic');
    assert.match(series.sourceId, /copernicus-era5-KOUROU\+storm-stress-test/);
    assert.equal(series.samples[1]?.meanRateMmPerHour, 0.4, 'first minute inside the ERA5 hour keeps the observed rate');
    const peak = Math.max(...series.samples.map((sample) => sample.meanRateMmPerHour));
    assert.ok(peak > 50 && peak <= KOUROU_STORM.peakMmPerHour, `peak ${peak}`);
  });

  test('the attack story covers every forged-message type plus network, identity and timing attacks', { skip }, () => {
    const scenario = createWorldScenario(full as LoadedDatasets);
    const fixtures = new Set(scenario.incidents.flatMap((incident) => (incident.kind.type === 'protectedMessageFixture' ? [incident.kind.fixture] : [])));
    assert.deepEqual([...fixtures].sort(), ['invalidSignature', 'replay', 'restrictedIdentity', 'revokedIdentity', 'tamperedCiphertext', 'unknownIdentity']);
    const types = new Set(scenario.incidents.map((incident) => incident.kind.type));
    for (const type of [
      'groundStationRansomware',
      'terrestrialLinkCut',
      'credentialRevocation',
      'gnssSpoofing',
      'gnssJamming',
      'managementPlaneCompromise',
      'trafficFlood',
    ])
      assert.ok(types.has(type as never), type);
  });

  test('world assessment variants are the world ones (no Turin node ids)', { skip }, () => {
    const scenario = createWorldScenario(full as LoadedDatasets);
    const ids = buildVariants(scenario, full as LoadedDatasets).map((variant) => variant.id);
    assert.deepEqual(ids, ['reference', 'no-osnma', 'timing-backup', 'post-quantum', 'combined']);
  });
});

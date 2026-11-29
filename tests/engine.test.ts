// Functional acceptance tests on the authoritative engine and assessment runner.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Scenario } from '../shared/domain.ts';
import { scenarioSchema } from '../shared/schemas.ts';
import { evaluateContracts } from '../server/assurance/contracts.ts';
import { computeServiceMetrics } from '../server/assurance/metrics.ts';
import { applyVariant, DEFAULT_VARIANTS, evaluateDataSourceContributions } from '../server/assessments/runner.ts';
import { emptyDatasets, officialGalileoHealthAt, type LoadedDatasets } from '../server/data/datasets.ts';
import { createDefaultScenario, DEFAULT_EPOCH_ISO } from '../server/scenarios/defaultScenario.ts';
import { SimulationEngine } from '../server/simulation/engine.ts';

const base = (): Scenario => createDefaultScenario(emptyDatasets());
const engineAt = (seconds: number, scenario: Scenario = base(), datasets?: LoadedDatasets) => {
  const engine = new SimulationEngine(scenario, datasets ? { datasets } : {});
  engine.runUntil(seconds * 1000);
  return engine;
};
const route = (engine: SimulationEngine) =>
  engine
    .allMessages()
    .filter((message) => message.serviceId === 'SVC-TELEMETRY' && message.attempts.length > 0)
    .at(-1);

describe('authoritative state', () => {
  test('default scenario validates against the project schema', () => {
    assert.equal(scenarioSchema.safeParse(base()).success, true);
  });

  test('adding a satellite changes the scenario state and geometry', () => {
    const engine = engineAt(10);
    const before = engine.snapshot({ running: false, speed: 1 }).satellites.length;
    const template = engine.scenario.satellites[0];
    assert.ok(template);
    engine.addSatellite({ ...structuredClone(template), id: 'TEST-SAT', isl: null });
    const snapshot = engine.snapshot({ running: false, speed: 1 });
    assert.equal(snapshot.satellites.length, before + 1);
    assert.ok(snapshot.satellites.some((satellite) => satellite.id === 'TEST-SAT'));
  });

  test('removing the serving satellite changes the terminal link set', () => {
    const engine = engineAt(10);
    const serving = engine.currentLinks().find((link) => link.nodeAId === 'UT-TURIN' && link.active);
    assert.ok(serving, 'terminal has a serving link');
    engine.removeSatellite(serving.nodeBId);
    assert.ok(!engine.currentLinks().some((link) => link.nodeBId === serving.nodeBId));
  });

  test('disabling a gateway makes its links ineligible and changes routing', () => {
    const engine = engineAt(10);
    engine.setGroundNodeEnabled('GW-A', false);
    assert.ok(
      engine
        .currentLinks()
        .filter((link) => link.nodeAId === 'GW-A')
        .every((link) => !link.eligible),
    );
    engine.sendMessageNow('SVC-TELEMETRY', null);
    engine.runUntil(engine.simTimeMs + 2000);
    const latest = route(engine);
    assert.ok(latest && !latest.attempts.at(-1)?.routeLinkIds.some((id) => id.includes('GW-A')));
  });
});

describe('satellite communication', () => {
  test('no eligible ground-satellite link below its elevation mask', () => {
    const engine = engineAt(30);
    for (const link of engine.currentLinks()) {
      if (link.kind === 'ground-satellite' && link.eligible) assert.ok((link.elevationDeg ?? -1) >= 10, link.id);
    }
  });

  test('band-incompatible satellites never form links (MEO has no Ku payload)', () => {
    const scenario = applyVariant(base(), DEFAULT_VARIANTS.find((variant) => variant.id === 'dual-band') ?? DEFAULT_VARIANTS[0]!);
    const engine = engineAt(30, scenario);
    assert.ok(!engine.currentLinks().some((link) => link.nodeBId.startsWith('MEO') && link.band === 'Ku'));
  });

  test('incompatible ISL interfaces cannot communicate', () => {
    const scenario = base();
    const [a, b] = scenario.satellites.filter((satellite) => satellite.isl);
    assert.ok(a?.isl && b?.isl);
    a.isl.neighbourSatelliteIds = [b.id];
    b.isl = { ...b.isl, interfaceType: 'rf-ka-isl' };
    const engine = engineAt(0, scenario);
    const link = engine.currentLinks().find((candidate) => candidate.id === `isl:${[a.id, b.id].sort().join(':')}`);
    assert.ok(link);
    assert.equal(link.eligible, false);
    assert.match(link.reasons.join(), /incompatible ISL/);
  });

  test('environmental data changes the link model and capacity', () => {
    const wet = engineAt(200);
    const dryScenario = base();
    dryScenario.environment.enabled = false;
    const dry = engineAt(200, dryScenario);
    const wetLink = wet.currentLinks().find((link) => link.nodeAId === 'GW-A' && link.kind === 'ground-satellite');
    assert.ok(wetLink);
    const dryLink = dry.link(wetLink.id);
    assert.ok(dryLink);
    assert.ok((wetLink.reverse.rainAttenuationDb ?? 0) > 5);
    assert.equal(dryLink.reverse.rainAttenuationDb, null);
    assert.ok(wetLink.reverse.capacityBitsPerSecond < dryLink.reverse.capacityBitsPerSecond);
  });

  test('transmission delay equals message bits / selected capacity; routes keep exact link ids', () => {
    const engine = engineAt(20);
    const message = route(engine);
    assert.ok(message);
    const attempt = message.attempts.at(-1);
    assert.ok(attempt);
    attempt.hops.forEach((hop, index) => {
      assert.equal(hop.linkId, attempt.routeLinkIds[index]);
      const expectedMs = ((message.transmittedBytes * 8) / hop.capacityBitsPerSecond) * 1000;
      assert.ok(Math.abs(hop.transmissionDelayMs - expectedMs) < 1e-9);
    });
  });

  test('handovers are recorded during the run', () => {
    const engine = engineAt(600);
    assert.ok(engine.allHandovers().some((handover) => handover.fromLinkId !== null && handover.toLinkId !== null));
  });

  test('without any gateway, fail-policy traffic is dropped and queue-policy traffic queues then drops', () => {
    const scenario = base();
    for (const node of scenario.groundNodes) if (node.kind === 'gateway') node.enabled = false;
    const engine = engineAt(20, scenario);
    const telemetry = engine.allMessages().filter((message) => message.serviceId === 'SVC-TELEMETRY');
    assert.ok(telemetry.length > 0 && telemetry.every((message) => message.status === 'dropped'));
    const command = engine.allMessages().find((message) => message.serviceId === 'SVC-COMMAND');
    assert.ok(command && (command.status === 'queued' || command.status === 'dropped'));
    assert.ok(engine.traceFor(command.id).some((event) => event.kind === 'queued'));
  });
});

describe('timing', () => {
  for (const [label, kind] of [
    ['reference loss incident', { type: 'timingReferenceLoss', receiverId: 'RX-TURIN', referenceId: 'REF-GALILEO' }],
    ['receiver degradation', { type: 'receiverDegradation', receiverId: 'RX-TURIN', suppressedSatelliteCount: 20 }],
    ['site power loss', { type: 'sitePowerLoss', siteId: 'site-turin' }],
  ] as const) {
    test(`holdover starts on ${label} and recovery relocks`, () => {
      const engine = engineAt(10);
      const id = engine.startIncidentNow(label, kind, 30);
      engine.runUntil(20_000);
      assert.equal(engine.timing()[0]?.mode, 'holdover');
      engine.endIncidentNow(id);
      engine.runUntil(50_000);
      assert.equal(engine.timing()[0]?.mode, 'locked');
    });
  }

  test('timing requirement violation makes the synchronisation service ineligible', () => {
    const engine = engineAt(600);
    const blocked = engine.allMessages().filter((message) => message.serviceId === 'SVC-SYNC' && message.status === 'blocked');
    assert.ok(blocked.length > 0);
    assert.ok(blocked.every((message) => message.createdAtMs > 300_000 && /Service not eligible/.test(message.statusReason)));
  });

  test('official status affects eligibility only when contemporaneous', () => {
    const datasets = emptyDatasets();
    datasets.galileoStatus = {
      retrievedIso: '2026-11-19T00:00:00Z',
      entries: [
        { svid: 1, status: 'USABLE' },
        { svid: 2, status: 'NOT USABLE' },
      ],
    };
    const health = officialGalileoHealthAt(datasets, Date.parse('2026-11-20T10:00:00Z'));
    assert.equal(health?.get(1), true);
    assert.equal(health?.get(2), false);
    assert.equal(officialGalileoHealthAt(datasets, Date.parse('2026-01-01T00:00:00Z')), null);
    datasets.naguWindows = [
      { svid: 1, noticeId: 'TEST', startMs: Date.parse('2026-11-20T09:00:00Z'), endMs: Date.parse('2026-11-20T11:00:00Z'), endSource: 'notice' },
    ];
    assert.equal(officialGalileoHealthAt(datasets, Date.parse('2026-11-20T10:00:00Z'))?.get(1), false);
    assert.equal(officialGalileoHealthAt(datasets, Date.parse('2026-11-20T12:00:00Z'))?.get(1), true, 'window ended');
  });

  test('recorded observations drive observed reception independently of prediction', () => {
    const datasets = emptyDatasets();
    datasets.receiverObservations = {
      markerName: 'TEST',
      timeSystem: 'GPS',
      intervalS: 30,
      epochs: [{ utcMs: Date.parse(DEFAULT_EPOCH_ISO), svids: new Set<number>() }],
    };
    const engine = engineAt(0, base(), datasets);
    const state = engine.timing()[0];
    assert.ok(state);
    assert.equal(state.galileo.observationSource, 'recorded');
    assert.equal(state.galileo.observedSatelliteIds.length, 0);
    assert.ok(state.galileo.expectedSatelliteIds.length >= 4);
    assert.equal(state.mode, 'unavailable');
  });
});

describe('security in the running engine', () => {
  test('every scheduled fixture is rejected for the documented reason', () => {
    const engine = engineAt(460);
    const fixtures = engine.allMessages().filter((message) => message.fixture !== null);
    assert.equal(fixtures.length, 6);
    const reasons = Object.fromEntries(fixtures.map((message) => [message.fixture, message.statusReason]));
    assert.match(reasons['tamperedCiphertext'] ?? '', /^Signature/);
    assert.match(reasons['invalidSignature'] ?? '', /^Signature/);
    assert.match(reasons['replay'] ?? '', /^Replay/);
    assert.match(reasons['unknownIdentity'] ?? '', /^Sender identity registered/);
    assert.match(reasons['revokedIdentity'] ?? '', /^Credential status/);
    assert.match(reasons['restrictedIdentity'] ?? '', /^Access policy/);
    assert.ok(fixtures.every((message) => message.status === 'rejected'));
  });

  test('relays never receive plaintext: transmitted bytes do not contain the payload', () => {
    const engine = engineAt(5);
    const message = engine.allMessages().find((candidate) => candidate.status === 'accepted');
    assert.ok(message);
    assert.ok(!Buffer.from(message.bytesHex, 'hex').includes(Buffer.from(`"service":"${message.serviceId}"`)));
  });
});

describe('assessment', () => {
  test('identical inputs produce identical logical outcomes', () => {
    const outcome = (engine: SimulationEngine) =>
      engine
        .allMessages()
        .map(
          (message) =>
            `${message.id}:${message.status}:${message.completedAtMs}:${message.attempts.map((attempt) => attempt.routeLinkIds.join('>')).join('|')}`,
        );
    assert.deepEqual(outcome(engineAt(120)), outcome(engineAt(120)));
  });

  test('playback granularity does not change outcomes', () => {
    const coarse = engineAt(90);
    const fine = new SimulationEngine(base());
    for (let time = 0; time <= 90_000; time += 777) fine.runUntil(time);
    fine.runUntil(90_000);
    assert.deepEqual(
      coarse.allMessages().map((message) => message.status),
      fine.allMessages().map((message) => message.status),
    );
  });

  test('failed requirements fail, missing evidence is unknown', () => {
    const engine = engineAt(600);
    const results = evaluateContracts(engine);
    const telemetry = results.find((result) => result.serviceId === 'SVC-TELEMETRY');
    assert.equal(telemetry?.requirements.find((result) => result.requirement.kind === 'requiredTerrainEvidence')?.status, 'Unknown');
    const bulk = results.find((result) => result.serviceId === 'SVC-BULK');
    assert.equal(bulk?.requirements.find((result) => result.requirement.kind === 'requiredCryptoProfile')?.status, 'Failed');
    const sync = results.find((result) => result.serviceId === 'SVC-SYNC');
    assert.equal(sync?.requirements.find((result) => result.requirement.kind === 'maxTimingUncertainty')?.status, 'Failed');
    assert.ok(computeServiceMetrics(engine, 'SVC-TELEMETRY').offered > 2000);
  });

  test('reference configuration has no overrides (not deliberately weakened)', () => {
    assert.deepEqual(DEFAULT_VARIANTS.find((variant) => variant.id === 'reference')?.overrides, {});
  });

  test('each data source is evaluated independently by ablation', () => {
    const contributions = evaluateDataSourceContributions(base(), emptyDatasets());
    const precipitation = contributions.find((entry) => entry.sourceId === 'precipitation');
    const galileo = contributions.find((entry) => entry.sourceId === 'galileo-geometry');
    assert.ok(precipitation && galileo);
    assert.ok(precipitation.changes.some((change) => /accepted|availability/.test(change)));
    assert.ok(galileo.changes.some((change) => /uncertainty|accepted/.test(change)));
  });
});

describe('key-establishment handshake traffic', () => {
  test('one handshake per session crosses the network at the real key-establishment size, outside service metrics', () => {
    const engine = engineAt(120);
    const handshakes = engine.handshakeMessages();
    const sessions = new Set(
      engine.scenario.services.filter((service) => service.startS <= 120).map((service) => `${service.senderIdentityId}>${service.recipientIdentityId}`),
    );
    assert.equal(handshakes.length, sessions.size);
    for (const handshake of handshakes) {
      assert.equal(handshake.payloadBytes, 32, 'classical profile: X25519 public key');
      assert.ok(handshake.attempts.length > 0, `${handshake.id} was routed`);
    }
    assert.ok(handshakes.some((handshake) => handshake.status === 'accepted'));
    assert.ok(engine.allMessages().every((message) => !message.handshake));
  });

  test('post-quantum handshakes carry the ML-KEM-768 ciphertext', () => {
    const scenario = base();
    scenario.cryptoProfile = 'post-quantum';
    const engine = engineAt(60, scenario);
    assert.ok(engine.handshakeMessages().length > 0);
    for (const handshake of engine.handshakeMessages()) assert.equal(handshake.payloadBytes, 1088);
  });
});

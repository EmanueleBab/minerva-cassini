// Threat library (docs/FEATURE_REQUIREMENTS.md R1–R3): each incident type changes
// the authoritative engine state the way its real-world pattern would.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { IncidentKind, Scenario } from '../shared/domain.ts';
import { scenarioSchema } from '../shared/schemas.ts';
import { evaluateContracts } from '../server/assurance/contracts.ts';
import { computeConsumerImpact } from '../server/assurance/impact.ts';
import { emptyDatasets } from '../server/data/datasets.ts';
import { createDefaultScenario } from '../server/scenarios/defaultScenario.ts';
import { SimulationEngine } from '../server/simulation/engine.ts';

function withOnly(kind: IncidentKind, startS = 5, endS: number | null = 200, mutate: (scenario: Scenario) => void = () => {}): Scenario {
  const scenario = createDefaultScenario(emptyDatasets());
  scenario.incidents = [{ id: 'T', name: kind.type, startS, endS, kind }];
  mutate(scenario);
  assert.equal(scenarioSchema.safeParse(scenario).success, true);
  return scenario;
}

const run = (scenario: Scenario, seconds: number) => {
  const engine = new SimulationEngine(scenario);
  engine.runUntil(seconds * 1000);
  return engine;
};

describe('threat library', () => {
  test('traffic flood exhausts every link of the targeted gateway (both directions)', () => {
    const engine = run(withOnly({ type: 'trafficFlood', nodeId: 'GW-A', offeredLoadBitsPerSecond: 5e9 }), 10);
    const gatewayLinks = engine.currentLinks().filter((link) => link.nodeAId === 'GW-A' && link.kind === 'ground-satellite');
    assert.ok(gatewayLinks.length > 0);
    assert.ok(gatewayLinks.every((link) => link.forward.capacityBitsPerSecond === 0 && link.reverse.capacityBitsPerSecond === 0 && !link.eligible));
    assert.ok(gatewayLinks.every((link) => link.reasons.some((reason) => /capacity exhausted/.test(reason))));
    // The 10 Gbit/s backhaul keeps the capacity the flood does not consume.
    assert.equal(engine.link('TL-GWA-SRV')?.forward.capacityBitsPerSecond, 5e9);
    const recent = engine.allMessages().filter((message) => message.createdAtMs > 6000 && message.attempts.length > 0);
    assert.ok(recent.every((message) => message.attempts.every((attempt) => attempt.routeLinkIds.every((id) => !gatewayLinks.some((link) => link.id === id)))));
  });

  test('ransomware takes the ground station out of service until recovery', () => {
    const engine = run(withOnly({ type: 'groundStationRansomware', nodeId: 'GW-B' }, 5, 20), 10);
    assert.ok(
      engine
        .currentLinks()
        .filter((link) => link.nodeAId === 'GW-B' && link.kind === 'ground-satellite')
        .every((link) => !link.eligible),
    );
    engine.runUntil(25_000);
    assert.ok(engine.currentLinks().some((link) => link.nodeAId === 'GW-B' && link.kind === 'ground-satellite' && link.eligible));
  });

  test('partial ransomware keeps the station up at the stated share of capacity', () => {
    const baseline = run(withOnly({ type: 'gatewayOutage', nodeId: 'GW-A' }, 500, null), 10);
    const engine = run(withOnly({ type: 'groundStationRansomware', nodeId: 'GW-B', remainingCapacityFraction: 0.5 }, 5, 20), 10);
    const gwB = (links: ReturnType<SimulationEngine['currentLinks']>) =>
      links.filter((link) => link.nodeAId === 'GW-B' && link.kind === 'ground-satellite' && link.eligible);
    const degraded = gwB(engine.currentLinks());
    assert.ok(degraded.length > 0, 'station still operational');
    for (const link of degraded) {
      const reference = gwB(baseline.currentLinks()).find((candidate) => candidate.id === link.id);
      if (!reference) continue;
      assert.ok(Math.abs(link.forward.capacityBitsPerSecond - reference.forward.capacityBitsPerSecond * 0.5) < 1, `${link.id} at half capacity`);
      assert.ok(link.reasons.some((reason) => /50 % of capacity left/.test(reason)));
    }
  });

  test('a partial management-plane compromise wipes only a seeded share of the terminals', () => {
    const engine = run(withOnly({ type: 'managementPlaneCompromise', terminalNodeIds: ['UT-TURIN', 'GW-A', 'GW-B'], fractionWiped: 1 / 3 }, 5, null), 10);
    const down = ['UT-TURIN', 'GW-A', 'GW-B'].filter((id) => !engine.snapshot({ running: false, speed: 1 }).operationalNodeIds.includes(id));
    assert.equal(down.length, 1);
  });

  test('management-plane compromise (KA-SAT pattern) wipes the terminals: no terminal link, telemetry undelivered', () => {
    const engine = run(withOnly({ type: 'managementPlaneCompromise', terminalNodeIds: ['UT-TURIN'] }, 5, null), 60);
    assert.ok(
      engine
        .currentLinks()
        .filter((link) => link.nodeAId === 'UT-TURIN')
        .every((link) => !link.eligible),
    );
    const late = engine.allMessages().filter((message) => message.serviceId === 'SVC-TELEMETRY' && message.createdAtMs > 6000);
    assert.ok(late.length > 0 && late.every((message) => message.status !== 'accepted'));
  });

  test('area jamming: receivers inside the radius lose Galileo, receivers outside do not', () => {
    const inside = run(withOnly({ type: 'gnssJamming', latitudeDeg: 45.1, longitudeDeg: 7.7, radiusKm: 30 }), 20).timing()[0];
    assert.equal(inside?.galileo.observedSatelliteIds.length, 0);
    assert.equal(inside?.mode, 'holdover');
    const outside = run(withOnly({ type: 'gnssJamming', latitudeDeg: 41.9, longitudeDeg: 12.5, radiusKm: 30 }), 20).timing()[0];
    assert.ok((outside?.galileo.observedSatelliteIds.length ?? 0) >= 4);
    assert.equal(outside?.mode, 'locked');
  });

  test('spoofing without OSNMA: receiver reports lock while its true error grows; the timing requirement fails UNDETECTED', () => {
    const engine = run(withOnly({ type: 'gnssSpoofing', receiverId: 'RX-TURIN', timeErrorRateNsPerS: 50 }, 10, null), 60);
    const state = engine.timing()[0];
    assert.ok(state);
    assert.equal(state.mode, 'locked');
    assert.equal(state.spoofingUndetected, true);
    assert.equal(state.estimatedUncertaintyNs, 30);
    assert.ok(Math.abs((state.trueTimeErrorNs ?? 0) - (30 + 50 * 50)) < 1e-6, `true error ${state.trueTimeErrorNs}`);
    const sync = evaluateContracts(engine).find((service) => service.serviceId === 'SVC-SYNC');
    const timing = sync?.requirements.find((result) => result.requirement.kind === 'maxTimingUncertainty');
    assert.equal(timing?.status, 'Failed');
    assert.match(timing?.explanation ?? '', /UNDETECTED/);
  });

  test('spoofing with OSNMA: forged messages rejected → spoofing suspected, holdover, no undetected error', () => {
    const scenario = withOnly({ type: 'gnssSpoofing', receiverId: 'RX-TURIN', timeErrorRateNsPerS: 50 }, 10, null, (candidate) => {
      for (const receiver of candidate.timingReceivers) receiver.osnmaEnabled = true;
    });
    const state = run(scenario, 60).timing()[0];
    assert.ok(state);
    assert.equal(state.spoofingUndetected, false);
    assert.equal(state.mode, 'holdover');
    assert.equal(state.galileo.classification.kind, 'Authentication failure — spoofing suspected');
    assert.equal(state.trueTimeErrorNs, state.estimatedUncertaintyNs);
  });

  test('downstream impact: the KA-SAT pattern takes the wind-farm control function down; no € figure without a user cost', () => {
    const engine = run(withOnly({ type: 'managementPlaneCompromise', terminalNodeIds: ['UT-TURIN'] }, 10, 70), 120);
    const wind = computeConsumerImpact(engine).find((consumer) => consumer.consumerId === 'CI-WIND-CONTROL');
    assert.ok(wind && wind.downtimeS >= 55 && wind.downtimeS <= 70, `downtime ${wind?.downtimeS}`);
    assert.equal(wind.outages, 1);
    assert.equal(wind.currentlyDown, false);
    assert.equal(wind.exposureEur, null);
    const priced = createDefaultScenario(emptyDatasets());
    priced.incidents = [{ id: 'T', name: 'mpc', startS: 10, endS: 70, kind: { type: 'managementPlaneCompromise', terminalNodeIds: ['UT-TURIN'] } }];
    for (const consumer of priced.criticalConsumers) consumer.costPerHourEur = 3600;
    const pricedWind = computeConsumerImpact(run(priced, 120)).find((consumer) => consumer.consumerId === 'CI-WIND-CONTROL');
    assert.ok(pricedWind && pricedWind.exposureEur !== null && Math.abs(pricedWind.exposureEur - pricedWind.downtimeS) < 1e-6, 'cost 3 600 €/h = 1 €/s');
  });
});

describe('robustness perturbation', () => {
  test('run 0 is the nominal scenario; other runs shift incidents within ±jitter, deterministically', async () => {
    const { perturb } = await import('../server/assessments/robustness.ts');
    const base = createDefaultScenario(emptyDatasets());
    assert.deepEqual(perturb(base, 0, 30).incidents, base.incidents);
    const first = perturb(base, 3, 30);
    assert.deepEqual(first, perturb(base, 3, 30), 'reproducible');
    first.incidents.forEach((incident, index) => {
      const original = base.incidents[index];
      assert.ok(original && Math.abs(incident.startS - original.startS) <= 30);
    });
    assert.notEqual(first.seed, base.seed);
  });
});

describe('link kinematics', () => {
  test('Doppler shift follows −f·ṙ/c from consecutive evaluations', () => {
    const engine = new SimulationEngine(createDefaultScenario(emptyDatasets()));
    engine.runUntil(20_000);
    const links = engine.currentLinks().filter((link) => link.kind === 'ground-satellite' && link.rangeRateMps !== null);
    assert.ok(links.length > 0);
    for (const link of links) {
      const expected = (-(link.reverse.frequencyGHz ?? 0) * 1e9 * (link.rangeRateMps ?? 0)) / 299_792_458;
      assert.ok(Math.abs((link.dopplerShiftHz ?? 0) - expected) < 1e-6);
      assert.ok(Math.abs(link.rangeRateMps ?? 0) < 8000, 'LEO/MEO range rates stay below orbital speed');
    }
  });
});

describe('mid-hop link loss', () => {
  test('a packet whose link drops while it is on the link is interrupted and re-routed from the sender', () => {
    const scenario = createDefaultScenario(emptyDatasets());
    scenario.incidents = [];
    const engine = new SimulationEngine(scenario);
    engine.runUntil(5_000);
    engine.sendMessageNow('SVC-BULK', null);
    engine.stepToNextMessage();
    const record = engine.allMessages().at(-1);
    assert.ok(record && record.serviceId === 'SVC-BULK');
    // Advance hop by hop until the packet is on the final satellite → terminal downlink.
    for (let guard = 0; guard < 20; guard++) {
      const step = engine.stepToNextHop(record.id);
      const hops = record.attempts.at(-1)?.hops ?? [];
      if (step?.type === 'hop-start' && hops.at(-1)?.toId === 'UT-TURIN') break;
    }
    assert.equal(record.attempts.at(-1)?.hops.at(-1)?.toId, 'UT-TURIN');
    engine.startIncidentNow('Terminal wiped mid-transmission', { type: 'managementPlaneCompromise', terminalNodeIds: ['UT-TURIN'] }, 30);
    engine.runUntil(engine.simTimeMs + 10_000);
    const trace = engine.traceFor(record.id);
    assert.ok(
      trace.some((event) => event.kind === 'hop-interrupted' && /lost during transmission/.test(event.summary)),
      trace.map((event) => event.summary).join(' | '),
    );
    assert.ok(trace.some((event) => event.kind === 'reroute'));
  });
});

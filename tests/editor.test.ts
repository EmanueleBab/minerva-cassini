// Scenario editor (gateway placement, removals, run length, OSNMA and cost edits), reference checks for
// scenarios and incidents, and the NIS2 evidence pack renderer.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { emptyDatasets } from '../server/data/datasets.ts';
import { createDefaultScenario } from '../server/scenarios/defaultScenario.ts';
import { applyScenarioEdits, incidentReferenceErrors, scenarioReferenceErrors } from '../server/scenarios/editor.ts';
import { SimulationEngine } from '../server/simulation/engine.ts';

const base = () => createDefaultScenario(emptyDatasets());

describe('scenario editor', () => {
  test('a user-placed gateway gets a Ka interface and fibre backhaul and joins the network', () => {
    const { scenario, errors } = applyScenarioEdits(base(), [
      { op: 'addGateway', name: 'Rome', latitudeDeg: 41.9, longitudeDeg: 12.5, altitudeM: 30, antennaCount: 3, eirpDbw: 60, gOverTDbPerK: 14 },
    ]);
    assert.deepEqual(errors, []);
    const gateway = scenario.groundNodes.find((node) => node.id === 'GW-ROME');
    assert.ok(gateway && gateway.kind === 'gateway' && gateway.interfaces[0]?.band === 'Ka');
    const backhaul = scenario.terrestrialLinks.find((link) => link.nodeAId === 'GW-ROME' && link.nodeBId === 'SRV-MILAN');
    assert.ok(backhaul && backhaul.lengthKm > 400 && backhaul.lengthKm < 900, `length ${backhaul?.lengthKm}`);
    const engine = new SimulationEngine(scenario);
    engine.runUntil(5000);
    assert.ok(engine.currentLinks().some((link) => link.nodeAId === 'GW-ROME' && link.kind === 'ground-satellite' && link.eligible));
  });

  test('removing a gateway drops its backhaul and incidents; removing a node that services need is rejected', () => {
    const removed = applyScenarioEdits(base(), [{ op: 'removeGroundNode', nodeId: 'GW-A' }]);
    assert.deepEqual(removed.errors, []);
    assert.ok(!removed.scenario.terrestrialLinks.some((link) => link.nodeAId === 'GW-A'));
    assert.ok(!removed.scenario.incidents.some((incident) => 'nodeId' in incident.kind && incident.kind.nodeId === 'GW-A'));
    const rejected = applyScenarioEdits(base(), [{ op: 'removeGroundNode', nodeId: 'UT-TURIN' }]);
    assert.ok(rejected.errors.some((error) => /missing node/.test(error)));
  });

  test('run length, OSNMA and downtime cost edits; unknown ids are reported', () => {
    const { scenario, errors } = applyScenarioEdits(base(), [
      { op: 'setRun', durationS: 1200 },
      { op: 'setOsnma', receiverId: 'RX-TURIN', enabled: true },
      { op: 'setConsumerCost', consumerId: 'CI-WIND-CONTROL', costPerHourEur: 12_000 },
    ]);
    assert.deepEqual(errors, []);
    assert.equal(scenario.durationS, 1200);
    assert.equal(scenario.timingReceivers[0]?.osnmaEnabled, true);
    assert.equal(scenario.criticalConsumers.find((consumer) => consumer.id === 'CI-WIND-CONTROL')?.costPerHourEur, 12_000);
    assert.ok(applyScenarioEdits(base(), [{ op: 'setOsnma', receiverId: 'NOPE', enabled: true }]).errors.length > 0);
  });

  test('the default scenario has no dangling references', () => {
    assert.deepEqual(scenarioReferenceErrors(base()), []);
  });

  test('incidents aimed at targets that do not exist are reported, for every incident type', () => {
    const scenario = base();
    assert.deepEqual(incidentReferenceErrors(scenario, 'X', { type: 'gnssSpoofing', receiverId: 'RX-TURIN', timeErrorRateNsPerS: 5 }), []);
    assert.match(
      incidentReferenceErrors(scenario, 'X', { type: 'gnssSpoofing', receiverId: 'TR-SUB', timeErrorRateNsPerS: 5 })[0] ?? '',
      /missing timing receiver TR-SUB/,
    );
    assert.equal(incidentReferenceErrors(scenario, 'X', { type: 'receiverDegradation', receiverId: 'NOPE', suppressedSatelliteCount: 3 }).length, 1);
    assert.equal(incidentReferenceErrors(scenario, 'X', { type: 'timingReferenceLoss', receiverId: 'RX-TURIN', referenceId: 'NOPE' }).length, 1);
    assert.equal(incidentReferenceErrors(scenario, 'X', { type: 'satelliteFailure', satelliteId: 'NOPE' }).length, 1);
    assert.equal(incidentReferenceErrors(scenario, 'X', { type: 'sitePowerLoss', siteId: 'NOPE' }).length, 1);
    assert.equal(incidentReferenceErrors(scenario, 'X', { type: 'credentialRevocation', identityId: 'NOPE' }).length, 1);
    assert.equal(incidentReferenceErrors(scenario, 'X', { type: 'protectedMessageFixture', serviceId: 'NOPE', fixture: 'replay' }).length, 1);
    assert.equal(incidentReferenceErrors(scenario, 'X', { type: 'managementPlaneCompromise', terminalNodeIds: ['UT-TURIN', 'NOPE'] }).length, 1);
    assert.equal(incidentReferenceErrors(scenario, 'X', { type: 'groundStationRansomware', nodeId: 'NOPE' }).length, 1);
    scenario.incidents.push({ id: 'BAD', name: 'bad', startS: 1, endS: 2, kind: { type: 'gnssSpoofing', receiverId: 'TR-SUB', timeErrorRateNsPerS: 1 } });
    assert.ok(scenarioReferenceErrors(scenario).some((error) => /BAD targets missing timing receiver TR-SUB/.test(error)));
  });
});

describe('evidence pack', () => {
  test('renders the matrix, critical functions and all ten NIS2 Art. 21(2) measures, with the disclaimer', async () => {
    const { runAssessment, DEFAULT_VARIANTS } = await import('../server/assessments/runner.ts');
    const { renderEvidencePackHtml } = await import('../server/assessments/evidencePack.ts');
    const scenario = base();
    scenario.durationS = 120;
    const report = runAssessment(scenario, emptyDatasets(), DEFAULT_VARIANTS.slice(0, 2));
    const html = renderEvidencePackHtml(report, scenario, [], null);
    for (const letter of 'abcdefghij') assert.ok(html.includes(`21(2)(${letter})`), `measure ${letter}`);
    assert.match(html, /not a certification of compliance/);
    assert.match(html, /Wind-farm remote monitoring/);
    assert.match(html, /class="matrix"/);
    assert.ok(!html.includes('<script'), 'static document');
  });
});

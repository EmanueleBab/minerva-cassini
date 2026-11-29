// Gateway-aware antenna assignment: a user terminal must not lock onto a satellite from which no gateway
// can be reached when another visible satellite has a path (direct or over inter-satellite links).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DirectionalLinkMetrics, LinkState, ScenarioGroundNode } from '../shared/domain.ts';
import { AntennaAssignment, gatewayReachableSatellites } from '../server/network/handover.ts';

function metrics(fromId: string, toId: string, capacity: number): DirectionalLinkMetrics {
  return {
    fromId,
    toId,
    frequencyGHz: 20,
    freeSpaceLossDb: null,
    rainAttenuationDb: null,
    rainRateMmPerHour: null,
    cloudAttenuationDb: null,
    scintillationFadeDb: null,
    carrierToNoiseDensityDbHz: null,
    esN0Db: null,
    modcodId: null,
    marginDb: 6,
    capacityBitsPerSecond: capacity,
  };
}

function link(id: string, kind: LinkState['kind'], nodeAId: string, nodeBId: string, elevationDeg: number | null, eligible = true): LinkState {
  return {
    id,
    kind,
    nodeAId,
    nodeBId,
    band: kind === 'ground-satellite' ? 'Ka' : null,
    interfaceId: kind === 'ground-satellite' ? 'ka' : null,
    eligible,
    active: false,
    reasons: [eligible ? 'eligible' : 'below mask'],
    notes: [],
    rangeM: 1e6,
    rangeRateMps: null,
    dopplerShiftHz: null,
    elevationDeg,
    azimuthDeg: null,
    propagationDelayMs: 3,
    terrainEvidence: 'clear',
    forward: metrics(nodeAId, nodeBId, 10e6),
    reverse: metrics(nodeBId, nodeAId, 10e6),
  };
}

function node(id: string, kind: ScenarioGroundNode['kind']): ScenarioGroundNode {
  return {
    id,
    name: id,
    kind,
    siteId: id,
    position: { latitudeDeg: 45, longitudeDeg: 7, altitudeM: 0 },
    enabled: true,
    antennaCount: 1,
    interfaces: [{ id: 'ka', band: 'Ka' } as ScenarioGroundNode['interfaces'][number]],
    topologyPosition: { x: 0, y: 0 },
  };
}

const nodes = [node('UT', 'userTerminal'), node('GW', 'gateway')];

test('reachability follows gateway contacts and eligible inter-satellite links only', () => {
  const links = [
    link('GW-S1', 'ground-satellite', 'GW', 'S1', 40),
    link('S1-S2', 'inter-satellite', 'S1', 'S2', null),
    link('S2-S3', 'inter-satellite', 'S2', 'S3', null, false),
  ];
  assert.deepEqual([...gatewayReachableSatellites(nodes, links)].sort(), ['S1', 'S2']);
});

test('terminal prefers a lower satellite with a gateway path over a higher isolated one', () => {
  const links = [
    link('UT-HIGH', 'ground-satellite', 'UT', 'HIGH', 80), // highest, but no gateway path
    link('UT-LOW', 'ground-satellite', 'UT', 'LOW', 30),
    link('GW-LOW', 'ground-satellite', 'GW', 'LOW', 35),
  ];
  const assignment = new AntennaAssignment(150, 3);
  assignment.update(0, nodes, links);
  assert.equal(links.find((candidate) => candidate.id === 'UT-LOW')?.active, true);
  assert.equal(links.find((candidate) => candidate.id === 'UT-HIGH')?.active, false);
});

test('terminal hands over when its satellite loses every gateway path', () => {
  const links = [
    link('UT-A', 'ground-satellite', 'UT', 'A', 70),
    link('UT-B', 'ground-satellite', 'UT', 'B', 30),
    link('GW-A', 'ground-satellite', 'GW', 'A', 40),
  ];
  const assignment = new AntennaAssignment(150, 3);
  assignment.update(0, nodes, links);
  assert.equal(links.find((candidate) => candidate.id === 'UT-A')?.active, true);
  // Gateway loses A and gains B: the terminal must move to B although A is still eligible and higher.
  const gatewayLink = links.find((candidate) => candidate.id === 'GW-A');
  if (gatewayLink) gatewayLink.eligible = false;
  links.push(link('GW-B', 'ground-satellite', 'GW', 'B', 40));
  const decisions = assignment.update(1000, nodes, links);
  const terminalDecision = decisions.find((decision) => decision.record.nodeId === 'UT');
  assert.equal(terminalDecision?.record.toLinkId, 'UT-B');
  assert.match(terminalDecision?.record.reason ?? '', /no gateway reachable/);
});

test('a gateway whose antennas are all busy with other satellites does not make a satellite reachable', () => {
  const busy = (gatewayId: string, satelliteId: string) => !(gatewayId === 'GW' && satelliteId === 'S9');
  const links = [link('GW-S9', 'ground-satellite', 'GW', 'S9', 40), link('GW-S1', 'ground-satellite', 'GW', 'S1', 40)];
  assert.deepEqual([...gatewayReachableSatellites(nodes, links, busy)], ['S1']);
});

test('gateway antenna limits are taken from the assignment state', () => {
  // GW has one antenna, already tracking A; B is visible to GW but cannot be served.
  const links = [
    link('GW-A', 'ground-satellite', 'GW', 'A', 60),
    link('GW-B', 'ground-satellite', 'GW', 'B', 30),
    link('UT-B', 'ground-satellite', 'UT', 'B', 80),
    link('UT-A', 'ground-satellite', 'UT', 'A', 20),
  ];
  const assignment = new AntennaAssignment(150, 3);
  // Gateways are assigned first, so already at t=0 the terminal knows B cannot be served.
  assignment.update(0, nodes, links);
  assert.equal(links.find((candidate) => candidate.id === 'GW-A')?.active, true);
  assert.equal(links.find((candidate) => candidate.id === 'UT-A')?.active, true, 'terminal uses A, the satellite the gateway can serve');
  assert.equal(links.find((candidate) => candidate.id === 'UT-B')?.active, false);
});

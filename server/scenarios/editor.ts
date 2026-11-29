// Scenario editing (Design mode). Edits are applied to a copy of the base
// scenario, validated (schema + references), and only then committed by the
// session (which resets the engine). Nothing is edited in place.

import { z } from 'zod';
import type { IncidentKind, Scenario, ScenarioGroundNode } from '../../shared/domain.ts';
import { scenarioSchema } from '../../shared/schemas.ts';
import { validateDependencies } from '../dependencies/dependencyGraph.ts';

const finite = z.number().finite();

export const scenarioEditSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('addGateway'),
    name: z.string().min(1).max(80),
    latitudeDeg: finite.min(-85).max(85),
    longitudeDeg: finite.min(-180).max(180),
    altitudeM: finite.min(-400).max(9000),
    antennaCount: z.number().int().min(1).max(8),
    eirpDbw: finite.min(30).max(80),
    gOverTDbPerK: finite.min(-10).max(40),
  }),
  z.object({ op: z.literal('removeGroundNode'), nodeId: z.string() }),
  z.object({ op: z.literal('setRun'), durationS: z.number().int().min(60).max(7200) }),
  z.object({ op: z.literal('setOsnma'), receiverId: z.string(), enabled: z.boolean() }),
  z.object({ op: z.literal('setConsumerCost'), consumerId: z.string(), costPerHourEur: finite.min(0).max(1e9).nullable() }),
]);

export type ScenarioEdit = z.infer<typeof scenarioEditSchema>;

function greatCircleKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((bLat - aLat) * rad) / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(((bLon - aLon) * rad) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Every reference in the scenario must point at something that exists. */
export function scenarioReferenceErrors(scenario: Scenario): string[] {
  const errors: string[] = [];
  const nodes = new Set(scenario.groundNodes.map((node) => node.id));
  const services = new Set(scenario.services.map((service) => service.id));
  const links = new Set(scenario.terrestrialLinks.map((link) => link.id));
  for (const link of scenario.terrestrialLinks) {
    if (!nodes.has(link.nodeAId) || !nodes.has(link.nodeBId)) errors.push(`Backhaul ${link.id} references a missing node`);
  }
  for (const service of scenario.services) {
    if (!nodes.has(service.sourceNodeId) || !nodes.has(service.destinationNodeId)) errors.push(`Service ${service.id} references a missing node`);
  }
  for (const identity of scenario.identities) if (!nodes.has(identity.nodeId)) errors.push(`Identity ${identity.id} is bound to a missing node`);
  for (const receiver of scenario.timingReceivers) if (!nodes.has(receiver.nodeId)) errors.push(`Timing receiver ${receiver.id} sits on a missing node`);
  for (const condition of scenario.conditions) {
    if (condition.kind.type === 'nodeOperational' && !nodes.has(condition.kind.nodeId))
      errors.push(`Dependency ${condition.id} needs missing node ${condition.kind.nodeId}`);
    if (condition.kind.type === 'terrestrialLinkUp' && !links.has(condition.kind.linkId))
      errors.push(`Dependency ${condition.id} needs missing link ${condition.kind.linkId}`);
  }
  for (const consumer of scenario.criticalConsumers) {
    for (const serviceId of consumer.dependsOnServiceIds)
      if (!services.has(serviceId)) errors.push(`Critical function ${consumer.id} depends on missing service ${serviceId}`);
  }
  for (const incident of scenario.incidents) errors.push(...incidentReferenceErrors(scenario, incident.id, incident.kind));
  return errors;
}

/** References of one incident that do not exist in the scenario (empty = every target exists). */
export function incidentReferenceErrors(scenario: Scenario, incidentId: string, kind: IncidentKind): string[] {
  const has = (ids: Iterable<string>, id: string) => [...ids].includes(id);
  const nodeIds = scenario.groundNodes.map((node) => node.id);
  const missing = (what: string, id: string) => `Incident ${incidentId} targets missing ${what} ${id}`;
  const receiver = (id: string) => scenario.timingReceivers.find((candidate) => candidate.id === id);
  switch (kind.type) {
    case 'gatewayOutage':
    case 'trafficFlood':
    case 'groundStationRansomware':
      return has(nodeIds, kind.nodeId) ? [] : [missing('node', kind.nodeId)];
    case 'managementPlaneCompromise':
      return kind.terminalNodeIds.filter((id) => !has(nodeIds, id)).map((id) => missing('terminal', id));
    case 'terrestrialLinkCut':
      return has(
        scenario.terrestrialLinks.map((link) => link.id),
        kind.linkId,
      )
        ? []
        : [missing('link', kind.linkId)];
    case 'satelliteFailure':
      return has(
        scenario.satellites.map((satellite) => satellite.id),
        kind.satelliteId,
      )
        ? []
        : [missing('satellite', kind.satelliteId)];
    case 'sitePowerLoss':
      return has(
        scenario.groundNodes.map((node) => node.siteId),
        kind.siteId,
      )
        ? []
        : [missing('site', kind.siteId)];
    case 'credentialRevocation':
      return has(
        scenario.identities.map((identity) => identity.id),
        kind.identityId,
      )
        ? []
        : [missing('identity', kind.identityId)];
    case 'protectedMessageFixture':
      return has(
        scenario.services.map((service) => service.id),
        kind.serviceId,
      )
        ? []
        : [missing('service', kind.serviceId)];
    case 'receiverDegradation':
    case 'gnssSpoofing':
      return receiver(kind.receiverId) ? [] : [missing('timing receiver', kind.receiverId)];
    case 'timingReferenceLoss': {
      const target = receiver(kind.receiverId);
      if (!target) return [missing('timing receiver', kind.receiverId)];
      return target.references.some((reference) => reference.id === kind.referenceId) ? [] : [missing(`reference of ${kind.receiverId}:`, kind.referenceId)];
    }
    case 'gnssJamming':
      return [];
  }
}

function uniqueId(base: string, taken: Set<string>): string {
  let candidate = base;
  for (let index = 2; taken.has(candidate); index++) candidate = `${base}-${index}`;
  return candidate;
}

export function applyScenarioEdits(base: Scenario, edits: ScenarioEdit[]): { scenario: Scenario; errors: string[] } {
  const scenario = structuredClone(base);
  const errors: string[] = [];
  for (const edit of edits) {
    switch (edit.op) {
      case 'addGateway': {
        const ids = new Set(scenario.groundNodes.map((node) => node.id));
        const slug =
          edit.name
            .toUpperCase()
            .replace(/[^A-Z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 20) || 'NEW';
        const id = uniqueId(`GW-${slug}`, ids);
        const node: ScenarioGroundNode = {
          id,
          name: `${edit.name} (user-placed gateway)`,
          kind: 'gateway',
          siteId: `site-${id.toLowerCase()}`,
          position: { latitudeDeg: edit.latitudeDeg, longitudeDeg: edit.longitudeDeg, altitudeM: edit.altitudeM },
          enabled: true,
          antennaCount: edit.antennaCount,
          interfaces: [
            {
              id: `${id}/ka`,
              band: 'Ka',
              eirpDbw: edit.eirpDbw,
              gOverTDbPerK: edit.gOverTDbPerK,
              uplinkSymbolRateBaud: 20e6,
              adaptation: 'ACM',
              ccmModcodId: null,
              elevationMaskDeg: 10,
              enabled: true,
              antennaDiameterM: 3.7, // same fictional gateway dish as GW-A/GW-B
            },
          ],
          topologyPosition: {
            x: 560 + 30 * (scenario.groundNodes.filter((candidate) => candidate.kind === 'gateway').length - 1),
            y: 120 + 70 * scenario.groundNodes.length,
          },
        };
        scenario.groundNodes.push(node);
        // Backhaul to every application server: fibre routed ~30 % longer than the great circle (assumption).
        for (const server of scenario.groundNodes.filter((candidate) => candidate.kind === 'server')) {
          const lengthKm = Math.max(1, greatCircleKm(edit.latitudeDeg, edit.longitudeDeg, server.position.latitudeDeg, server.position.longitudeDeg) * 1.3);
          scenario.terrestrialLinks.push({
            id: uniqueId(`TL-${id}-${server.id}`, new Set(scenario.terrestrialLinks.map((link) => link.id))),
            name: `Backhaul ${id} ↔ ${server.id} (fibre, user-placed)`,
            nodeAId: id,
            nodeBId: server.id,
            capacityBitsPerSecond: 10e9,
            lengthKm: Math.round(lengthKm),
            enabled: true,
          });
        }
        // The new gateway + backhaul becomes one more alternative wherever ground paths are alternatives.
        const upId = `COND-${id}-UP`;
        const backhaulIds = scenario.terrestrialLinks.filter((link) => link.nodeAId === id).map((link) => `COND-BACKHAUL-${link.id}`);
        scenario.conditions.push({ id: upId, name: `${id} operational`, kind: { type: 'nodeOperational', nodeId: id } });
        for (const link of scenario.terrestrialLinks.filter((candidate) => candidate.nodeAId === id)) {
          scenario.conditions.push({ id: `COND-BACKHAUL-${link.id}`, name: `Backhaul ${link.id} up`, kind: { type: 'terrestrialLinkUp', linkId: link.id } });
        }
        const pathId = `COND-PATH-${id}`;
        scenario.conditions.push({ id: pathId, name: `Ground path via ${id}`, kind: { type: 'composite', allOf: [upId, ...backhaulIds], anyOf: [] } });
        for (const condition of scenario.conditions) {
          if (condition.kind.type !== 'composite') continue;
          for (const group of condition.kind.anyOf) if (group.some((member) => member.startsWith('COND-PATH-')) && !group.includes(pathId)) group.push(pathId);
        }
        break;
      }
      case 'removeGroundNode': {
        scenario.groundNodes = scenario.groundNodes.filter((node) => node.id !== edit.nodeId);
        scenario.terrestrialLinks = scenario.terrestrialLinks.filter((link) => link.nodeAId !== edit.nodeId && link.nodeBId !== edit.nodeId);
        scenario.incidents = scenario.incidents.filter(
          (incident) =>
            !('nodeId' in incident.kind && incident.kind.nodeId === edit.nodeId) &&
            !(
              incident.kind.type === 'terrestrialLinkCut' && !scenario.terrestrialLinks.some((link) => link.id === (incident.kind as { linkId: string }).linkId)
            ),
        );
        scenario.environment.precipitation = scenario.environment.precipitation.filter((series) => series.siteNodeId !== edit.nodeId);
        // Conditions about the removed node or its links can no longer hold. A composite that needs one of
        // them (allOf) or loses every alternative of an anyOf group cannot hold either: remove until stable.
        const remainingLinks = new Set(scenario.terrestrialLinks.map((link) => link.id));
        const dropped = new Set(
          scenario.conditions
            .filter(
              (condition) =>
                (condition.kind.type === 'nodeOperational' && condition.kind.nodeId === edit.nodeId) ||
                (condition.kind.type === 'terrestrialLinkUp' && !remainingLinks.has(condition.kind.linkId)),
            )
            .map((condition) => condition.id),
        );
        for (let changed = true; changed; ) {
          changed = false;
          for (const condition of scenario.conditions) {
            if (dropped.has(condition.id) || condition.kind.type !== 'composite') continue;
            const kind = condition.kind;
            if (kind.allOf.some((id) => dropped.has(id)) || kind.anyOf.some((group) => group.every((id) => dropped.has(id)))) {
              dropped.add(condition.id);
              changed = true;
            }
          }
        }
        scenario.conditions = scenario.conditions
          .filter((condition) => !dropped.has(condition.id))
          .map((condition) =>
            condition.kind.type === 'composite'
              ? { ...condition, kind: { ...condition.kind, anyOf: condition.kind.anyOf.map((group) => group.filter((id) => !dropped.has(id))) } }
              : condition,
          );
        for (const service of scenario.services)
          if (service.eligibilityConditionId && dropped.has(service.eligibilityConditionId)) service.eligibilityConditionId = null;
        for (const receiver of scenario.timingReceivers) {
          for (const reference of receiver.references)
            if (reference.requiresConditionId && dropped.has(reference.requiresConditionId)) reference.enabled = false;
        }
        break;
      }
      case 'setRun':
        scenario.durationS = edit.durationS;
        for (const service of scenario.services) service.endS = Math.min(Math.max(service.endS, edit.durationS - 20), edit.durationS);
        break;
      case 'setOsnma': {
        const receiver = scenario.timingReceivers.find((candidate) => candidate.id === edit.receiverId);
        if (!receiver) errors.push(`Unknown timing receiver ${edit.receiverId}`);
        else receiver.osnmaEnabled = edit.enabled;
        break;
      }
      case 'setConsumerCost': {
        const consumer = scenario.criticalConsumers.find((candidate) => candidate.id === edit.consumerId);
        if (!consumer) errors.push(`Unknown critical function ${edit.consumerId}`);
        else consumer.costPerHourEur = edit.costPerHourEur;
        break;
      }
    }
  }
  const parsed = scenarioSchema.safeParse(scenario);
  if (!parsed.success) errors.push(...parsed.error.issues.slice(0, 5).map((issue) => `${issue.path.join('.')}: ${issue.message}`));
  errors.push(...scenarioReferenceErrors(scenario), ...validateDependencies(scenario.conditions));
  return { scenario, errors };
}

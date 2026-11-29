// Routing in two separate stages:
//  1. Eligibility: which directed edges may carry this message right now
//     (active link, capacity in the direction of travel, operational relay,
//     user terminals never relay, optional service constraints).
//  2. Optimisation: Dijkstra over eligible edges minimising expected delivery
//     delay = queueing + transmission + propagation per hop.
// The exact link identifiers of the chosen path are preserved.

import type { GroundNodeKind, LinkState } from '../../shared/domain.ts';
import { capacityTowards, otherEnd } from './linkEvaluation.ts';

export interface DirectedEdge {
  link: LinkState;
  fromId: string;
  toId: string;
  capacityBitsPerSecond: number;
}

export interface RoutingContext {
  links: LinkState[];
  nodeKinds: ReadonlyMap<string, GroundNodeKind | 'satellite'>;
  operationalNodeIds: ReadonlySet<string>;
  /** Earliest time each directed link (`${linkId}>${fromId}`) is free, for queueing estimates. */
  busyUntilMs: ReadonlyMap<string, number>;
  nowMs: number;
}

export interface Route {
  nodeIds: string[];
  linkIds: string[];
  estimatedDelayMs: number;
  bottleneckCapacityBitsPerSecond: number;
}

export function directedLinkKey(linkId: string, fromId: string): string {
  return `${linkId}>${fromId}`;
}

export function eligibleEdges(context: RoutingContext, sourceId: string, destinationId: string): Map<string, DirectedEdge[]> {
  const adjacency = new Map<string, DirectedEdge[]>();
  for (const link of context.links) {
    if (!link.active) continue;
    for (const fromId of [link.nodeAId, link.nodeBId]) {
      const toId = otherEnd(link, fromId);
      const capacity = capacityTowards(link, fromId);
      if (capacity <= 0) continue;
      const relayKind = context.nodeKinds.get(fromId);
      // Terminals and servers originate or terminate traffic but never relay it.
      if (fromId !== sourceId && (relayKind === 'userTerminal' || relayKind === 'server')) continue;
      if (toId !== destinationId && context.nodeKinds.get(toId) === 'userTerminal') continue;
      const satelliteNode = context.nodeKinds.get(fromId) === 'satellite' || context.nodeKinds.get(toId) === 'satellite';
      if (!satelliteNode && (!context.operationalNodeIds.has(fromId) || !context.operationalNodeIds.has(toId))) continue;
      const edges = adjacency.get(fromId) ?? [];
      edges.push({ link, fromId, toId, capacityBitsPerSecond: capacity });
      adjacency.set(fromId, edges);
    }
  }
  return adjacency;
}

export function hopDelayMs(
  edge: DirectedEdge,
  messageBits: number,
  earliestStartMs: number,
  busyUntilMs: ReadonlyMap<string, number>,
): { queueingMs: number; transmissionMs: number; propagationMs: number } {
  const busyUntil = busyUntilMs.get(directedLinkKey(edge.link.id, edge.fromId)) ?? 0;
  return {
    queueingMs: Math.max(0, busyUntil - earliestStartMs),
    transmissionMs: (messageBits / edge.capacityBitsPerSecond) * 1000,
    propagationMs: edge.link.propagationDelayMs,
  };
}

export function findRoute(context: RoutingContext, sourceId: string, destinationId: string, messageBits: number): Route | null {
  const adjacency = eligibleEdges(context, sourceId, destinationId);
  const arrival = new Map<string, number>([[sourceId, context.nowMs]]);
  const previous = new Map<string, DirectedEdge>();
  const settled = new Set<string>();
  // The graph is small (tens to low hundreds of vertices); a linear scan keeps this readable.
  for (;;) {
    let current: string | null = null;
    let best = Number.POSITIVE_INFINITY;
    for (const [nodeId, time] of arrival) {
      if (!settled.has(nodeId) && (time < best || (time === best && current !== null && nodeId < current))) {
        best = time;
        current = nodeId;
      }
    }
    if (current === null) return null;
    if (current === destinationId) break;
    settled.add(current);
    for (const edge of adjacency.get(current) ?? []) {
      if (settled.has(edge.toId)) continue;
      const delay = hopDelayMs(edge, messageBits, best, context.busyUntilMs);
      const candidate = best + delay.queueingMs + delay.transmissionMs + delay.propagationMs;
      const known = arrival.get(edge.toId);
      if (known === undefined || candidate < known) {
        arrival.set(edge.toId, candidate);
        previous.set(edge.toId, edge);
      }
    }
  }

  const linkIds: string[] = [];
  const nodeIds: string[] = [destinationId];
  let bottleneck = Number.POSITIVE_INFINITY;
  let cursor = destinationId;
  while (cursor !== sourceId) {
    const edge = previous.get(cursor);
    if (!edge) return null;
    linkIds.unshift(edge.link.id);
    nodeIds.unshift(edge.fromId);
    bottleneck = Math.min(bottleneck, edge.capacityBitsPerSecond);
    cursor = edge.fromId;
  }
  return {
    nodeIds,
    linkIds,
    estimatedDelayMs: (arrival.get(destinationId) ?? context.nowMs) - context.nowMs,
    bottleneckCapacityBitsPerSecond: bottleneck,
  };
}

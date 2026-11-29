// Rendering helpers shared by the three synchronised views. They only derive
// screen geometry from engine state; no simulation quantity is computed here.

import type { EngineSnapshot, HopRecord, LinkState, MessageRecord, Scenario, ScheduledIncident } from '../../shared/domain.ts';

export type Selection =
  | { kind: 'node'; id: string }
  | { kind: 'satellite'; id: string }
  | { kind: 'link'; id: string }
  | { kind: 'message'; id: string }
  | null;

export const BAND_COLOUR: Record<string, string> = { Ka: 'var(--link-ka)', Ku: 'var(--link-ku)' };
export const BAND_COLOUR_HEX: Record<string, string> = { Ka: '#5aa9e6', Ku: '#c9a35a' };

export function linkColour(link: LinkState): string {
  if (link.kind === 'terrestrial') return 'var(--link-terrestrial)';
  if (link.kind === 'inter-satellite') return 'var(--link-isl)';
  return BAND_COLOUR[link.band ?? 'Ka'] ?? 'var(--link-ka)';
}

export function linkColourHex(link: LinkState): string {
  if (link.kind === 'terrestrial') return '#b7bec6';
  if (link.kind === 'inter-satellite') return '#8fc7a8';
  return BAND_COLOUR_HEX[link.band ?? 'Ka'] ?? '#5aa9e6';
}

/** The hop a message is currently traversing at the snapshot time, if any. */
export function currentHop(message: MessageRecord | null, simTimeMs: number): { hop: HopRecord; fraction: number } | null {
  if (!message) return null;
  for (const attempt of [...message.attempts].reverse()) {
    for (const hop of attempt.hops) {
      if (!hop) continue;
      if (simTimeMs >= hop.startMs && simTimeMs <= hop.arrivalMs && hop.arrivalMs > hop.startMs) {
        return { hop, fraction: (simTimeMs - hop.startMs) / (hop.arrivalMs - hop.startMs) };
      }
    }
  }
  return null;
}

/** Link ids of the most recent attempt of the selected message (exact route identifiers). */
export function selectedRouteLinkIds(message: MessageRecord | null): Set<string> {
  const attempt = message?.attempts.at(-1);
  return new Set(attempt?.routeLinkIds ?? []);
}

/** Satellites worth drawing in the logical topology: serving, on the route, or selected. */
export function relevantSatelliteIds(snapshot: EngineSnapshot, routeLinks: Set<string>, selection: Selection): string[] {
  const ids = new Set<string>();
  for (const link of snapshot.links) {
    if (link.kind === 'ground-satellite' && (link.active || routeLinks.has(link.id))) ids.add(link.nodeBId);
    if (link.kind === 'inter-satellite' && routeLinks.has(link.id)) {
      ids.add(link.nodeAId);
      ids.add(link.nodeBId);
    }
  }
  if (selection?.kind === 'satellite') ids.add(selection.id);
  return [...ids].sort();
}

/** Closed ring approximating a geodesic circle (for display only). */
export function circleRing(latitudeDeg: number, longitudeDeg: number, radiusKm: number, points = 72): Array<[number, number]> {
  const ring: Array<[number, number]> = [];
  const angular = radiusKm / 6371.0088;
  const lat1 = (latitudeDeg * Math.PI) / 180;
  const lon1 = (longitudeDeg * Math.PI) / 180;
  for (let index = 0; index <= points; index++) {
    const bearing = (2 * Math.PI * index) / points;
    const lat2 = Math.asin(Math.sin(lat1) * Math.cos(angular) + Math.cos(lat1) * Math.sin(angular) * Math.cos(bearing));
    const lon2 = lon1 + Math.atan2(Math.sin(bearing) * Math.sin(angular) * Math.cos(lat1), Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2));
    ring.push([(lon2 * 180) / Math.PI, (lat2 * 180) / Math.PI]);
  }
  return ring;
}

/** Short labels for the active incidents that hit a ground node. */
export function nodeThreatTags(nodeId: string, incidents: ScheduledIncident[], scenario: Scenario): string[] {
  const tags: string[] = [];
  for (const incident of incidents) {
    const kind = incident.kind;
    if (kind.type === 'trafficFlood' && kind.nodeId === nodeId) tags.push('DDoS');
    if (kind.type === 'groundStationRansomware' && kind.nodeId === nodeId) tags.push('ransomware');
    if (kind.type === 'managementPlaneCompromise' && kind.terminalNodeIds.includes(nodeId)) tags.push('wiped');
    if (kind.type === 'gatewayOutage' && kind.nodeId === nodeId) tags.push('outage');
    if (kind.type === 'gnssSpoofing' && scenario.timingReceivers.some((receiver) => receiver.id === kind.receiverId && receiver.nodeId === nodeId))
      tags.push('GNSS spoofed');
    if (kind.type === 'gnssJamming') {
      const node = scenario.groundNodes.find((candidate) => candidate.id === nodeId);
      const receiverHere = scenario.timingReceivers.some((receiver) => receiver.nodeId === nodeId);
      if (node && receiverHere) {
        const dLat = ((node.position.latitudeDeg - kind.latitudeDeg) * Math.PI) / 180;
        const dLon = ((node.position.longitudeDeg - kind.longitudeDeg) * Math.PI) / 180;
        const h =
          Math.sin(dLat / 2) ** 2 +
          Math.cos((kind.latitudeDeg * Math.PI) / 180) * Math.cos((node.position.latitudeDeg * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
        if (2 * 6371.0088 * Math.asin(Math.sqrt(h)) <= kind.radiusKm) tags.push('GNSS jammed');
      }
    }
  }
  return tags;
}

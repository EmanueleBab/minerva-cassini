// Antenna assignment and handover. Each ground node has `antennaCount` slots;
// each slot tracks at most one satellite. A slot keeps its satellite while the
// link stays eligible (sticky), returns to a preferred band when one becomes
// eligible with margin above the hysteresis, and otherwise hands over to the
// best eligible alternative. A new contact becomes usable only after the
// (synthetic, configurable) handover/acquisition duration.

import type { HandoverRecord, LinkState, ScenarioGroundNode } from '../../shared/domain.ts';

interface AntennaSlot {
  linkId: string | null;
  usableFromMs: number;
}

export interface HandoverDecision {
  record: HandoverRecord;
  previousLinkId: string | null;
}

/** Both directions carry traffic; a one-directional link cannot serve request/response services. */
function bidirectional(link: LinkState): boolean {
  return link.forward.capacityBitsPerSecond > 0 && link.reverse.capacityBitsPerSecond > 0;
}

function minimumMarginDb(link: LinkState): number {
  const margins = [link.forward.marginDb, link.reverse.marginDb].filter((margin): margin is number => margin !== null);
  return margins.length === 0 ? Number.POSITIVE_INFINITY : Math.min(...margins);
}

/**
 * Satellites from which a gateway can be reached: satellites with an eligible bidirectional link to a
 * gateway, plus everything connected to them through eligible inter-satellite links. Uses eligibility,
 * not assignment, so it does not depend on the order in which nodes are assigned.
 */
export function gatewayReachableSatellites(
  nodes: ScenarioGroundNode[],
  links: LinkState[],
  canServe: (gatewayId: string, satelliteId: string) => boolean = () => true,
): Set<string> {
  const gatewayIds = new Set(nodes.filter((node) => node.kind === 'gateway').map((node) => node.id));
  const reachable = new Set<string>();
  const queue: string[] = [];
  for (const link of links) {
    if (
      link.kind === 'ground-satellite' &&
      link.eligible &&
      bidirectional(link) &&
      gatewayIds.has(link.nodeAId) &&
      canServe(link.nodeAId, link.nodeBId) &&
      !reachable.has(link.nodeBId)
    ) {
      reachable.add(link.nodeBId);
      queue.push(link.nodeBId);
    }
  }
  const neighbours = new Map<string, string[]>();
  for (const link of links) {
    if (link.kind !== 'inter-satellite' || !link.eligible) continue;
    neighbours.set(link.nodeAId, [...(neighbours.get(link.nodeAId) ?? []), link.nodeBId]);
    neighbours.set(link.nodeBId, [...(neighbours.get(link.nodeBId) ?? []), link.nodeAId]);
  }
  for (let index = 0; index < queue.length; index++) {
    for (const next of neighbours.get(queue[index] ?? '') ?? []) {
      if (!reachable.has(next)) {
        reachable.add(next);
        queue.push(next);
      }
    }
  }
  return reachable;
}

export class AntennaAssignment {
  private readonly slots = new Map<string, AntennaSlot[]>();
  private initialised = false;
  private readonly handoverDurationMs: number;
  private readonly hysteresisDb: number;

  constructor(handoverDurationMs: number, hysteresisDb: number) {
    this.handoverDurationMs = handoverDurationMs;
    this.hysteresisDb = hysteresisDb;
  }

  /** Updates assignments, marks `active` on usable links and returns handovers that occurred. */
  update(nowMs: number, nodes: ScenarioGroundNode[], links: LinkState[]): HandoverDecision[] {
    const decisions: HandoverDecision[] = [];
    const byId = new Map(links.map((link) => [link.id, link]));
    // A gateway can serve a satellite it already tracks, or any satellite while it has a free antenna
    // (all antennas busy with other satellites = not reachable). Gateways are assigned first, so terminals
    // see this evaluation's gateway state.
    let reachableCache: Set<string> | null = null;
    const reachableSatellites = () =>
      (reachableCache ??= gatewayReachableSatellites(nodes, links, (gatewayId, satelliteId) => {
        const slots = this.slots.get(gatewayId);
        if (!slots) return true;
        const tracked = slots.map((slot) => (slot.linkId ? byId.get(slot.linkId) : undefined)).filter((link) => link?.eligible);
        return tracked.length < slots.length || tracked.some((link) => link?.nodeBId === satelliteId);
      }));
    const ordered = [...nodes].sort((a, b) => Number(b.kind === 'gateway') - Number(a.kind === 'gateway'));
    for (const node of ordered) {
      const interfacePreference = node.interfaces.map((radio) => radio.id);
      // User terminals prefer satellites from which a gateway is reachable (no point in a contact that
      // cannot carry traffic anywhere). Gateways themselves need no such check.
      const reachable = node.kind === 'userTerminal' ? reachableSatellites() : null;
      const gatewayAware = reachable !== null && reachable.size > 0;
      const reaches = (link: LinkState) => !gatewayAware || (reachable?.has(link.nodeBId) ?? true);
      const candidates = links
        .filter((link) => link.kind === 'ground-satellite' && link.nodeAId === node.id && link.eligible)
        .sort((a, b) => {
          const usability = Number(bidirectional(b)) - Number(bidirectional(a));
          if (usability !== 0) return usability;
          const reachability = Number(reaches(b)) - Number(reaches(a));
          if (reachability !== 0) return reachability;
          const preference = interfacePreference.indexOf(a.interfaceId ?? '') - interfacePreference.indexOf(b.interfaceId ?? '');
          return preference !== 0 ? preference : (b.elevationDeg ?? 0) - (a.elevationDeg ?? 0);
        });
      let slots = this.slots.get(node.id);
      if (!slots) {
        slots = Array.from({ length: node.antennaCount }, () => ({ linkId: null, usableFromMs: 0 }));
        this.slots.set(node.id, slots);
      }
      const usedSatellites = new Set<string>();
      const assignedLinkIds = new Set<string>();
      for (const slot of slots) {
        const current = slot.linkId ? byId.get(slot.linkId) : undefined;
        if (current?.eligible) {
          usedSatellites.add(current.nodeBId);
          assignedLinkIds.add(current.id);
        }
      }

      for (const slot of slots) {
        const current = slot.linkId ? byId.get(slot.linkId) : undefined;
        const available = candidates.filter((candidate) => !usedSatellites.has(candidate.nodeBId) && !assignedLinkIds.has(candidate.id));
        let next: LinkState | undefined;
        let reason: string;
        if (current?.eligible && !bidirectional(current) && available[0] && bidirectional(available[0])) {
          next = available[0];
          reason = `current link one-directional (${current.forward.capacityBitsPerSecond > 0 ? 'downlink' : 'uplink'} below threshold); bidirectional alternative available`;
        } else if (current?.eligible && bidirectional(current) && !reaches(current) && available[0] && bidirectional(available[0]) && reaches(available[0])) {
          next = available[0];
          reason = `no gateway reachable from ${current.nodeBId}; ${available[0].nodeBId} has a path to a gateway`;
        } else if (current?.eligible) {
          const preferred = available[0];
          const currentRank = interfacePreference.indexOf(current.interfaceId ?? '');
          if (preferred && interfacePreference.indexOf(preferred.interfaceId ?? '') < currentRank && minimumMarginDb(preferred) >= this.hysteresisDb) {
            next = preferred;
            reason = `preferred interface ${preferred.interfaceId ?? '?'} eligible again (margin ≥ ${this.hysteresisDb} dB)`;
          } else {
            continue; // sticky: keep the current contact
          }
        } else {
          next = available[0];
          reason = current
            ? `current link unsuitable: ${current.reasons.filter((text) => text !== 'eligible').join('; ') || 'not eligible'}`
            : slot.linkId
              ? 'current link no longer exists (satellite set)'
              : 'acquisition';
        }
        if (!next && !slot.linkId) continue;
        const previousLinkId = slot.linkId;
        const durationMs = this.initialised ? this.handoverDurationMs : 0;
        if (previousLinkId) {
          const previous = byId.get(previousLinkId);
          if (previous) {
            usedSatellites.delete(previous.nodeBId);
            assignedLinkIds.delete(previous.id);
          }
        }
        slot.linkId = next?.id ?? null;
        slot.usableFromMs = nowMs + durationMs;
        if (next) {
          usedSatellites.add(next.nodeBId);
          assignedLinkIds.add(next.id);
        }
        if (this.initialised || previousLinkId) {
          decisions.push({
            previousLinkId,
            record: {
              atMs: nowMs,
              nodeId: node.id,
              fromLinkId: previousLinkId,
              toLinkId: next?.id ?? null,
              durationMs: next ? durationMs : 0,
              reason: next ? reason : `${reason}; no eligible alternative`,
              interruptedAttemptIds: [],
            },
          });
        }
      }
    }
    this.initialised = true;

    for (const link of links) {
      if (link.kind !== 'ground-satellite') continue;
      const slot = this.slots.get(link.nodeAId)?.find((candidate) => candidate.linkId === link.id);
      link.active = link.eligible && slot !== undefined && nowMs >= slot.usableFromMs;
      if (slot && link.eligible && nowMs < slot.usableFromMs) link.notes.push(`handover in progress until ${slot.usableFromMs} ms`);
    }
    return decisions;
  }

  /** Earliest time a pending handover completes, so the engine can re-evaluate exactly then. */
  pendingActivationTimes(nowMs: number): number[] {
    const times: number[] = [];
    for (const slots of this.slots.values()) for (const slot of slots) if (slot.linkId && slot.usableFromMs > nowMs) times.push(slot.usableFromMs);
    return times;
  }

  servingLinkIds(nodeId: string): string[] {
    return (this.slots.get(nodeId) ?? []).map((slot) => slot.linkId).filter((id): id is string => id !== null);
  }
}

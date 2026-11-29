// Helpers shared by the pitch globe and its overlays (display only; engine data in, screen data out).

import type { EngineSnapshot, HopRecord, MessageRecord, Scenario } from '../../shared/domain.ts';

/** Categorical slots 1–7 (validated for the dark pitch surface: lightness, chroma, CVD, contrast). */
export const SERVICE_COLOURS = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#0ca30c', '#9085e9'];

export function serviceColour(scenario: Scenario, serviceId: string): string {
  const index = scenario.services.findIndex((service) => service.id === serviceId);
  return SERVICE_COLOURS[index % SERVICE_COLOURS.length] ?? '#d0d6dc';
}

/**
 * Slow-motion replay. A real crossing of the network takes tens of milliseconds, far too short to see,
 * so each traced packet is replayed over REPLAY_WALL_MS of wall time along its exact engine hops. Hop
 * order and the relative duration of every hop are preserved; only the time scale changes (and the
 * factor is shown on screen).
 */
export const REPLAY_WALL_MS = 3600;
const PER_SERVICE = 2;

export function flightMs(message: MessageRecord): number {
  const hops = message.attempts.at(-1)?.hops ?? [];
  return hops.reduce((sum, hop) => sum + Math.max(0.001, hop.arrivalMs - hop.startMs), 0);
}

/** Position along the hops for a replay progress 0…1, weighting each hop by its real duration. */
export function replayHop(message: MessageRecord, progress: number): { hop: HopRecord; index: number; fraction: number } | null {
  const hops = message.attempts.at(-1)?.hops ?? [];
  if (hops.length === 0 || progress < 0 || progress >= 1) return null;
  let remaining = progress * flightMs(message);
  for (const [index, hop] of hops.entries()) {
    const duration = Math.max(0.001, hop.arrivalMs - hop.startMs);
    if (remaining <= duration) return { hop, index, fraction: remaining / duration };
    remaining -= duration;
  }
  return null;
}

export interface Replay {
  /** Called once per snapshot: registers newly seen messages. */
  observe(snapshot: EngineSnapshot): void;
  progressOf(messageId: string): number;
  /** Messages being replayed: the newest PER_SERVICE of each service seen recently. */
  active(snapshot: EngineSnapshot): MessageRecord[];
  followed(snapshot: EngineSnapshot, serviceId: string | null): MessageRecord | null;
}

export function createReplay(): Replay {
  const seen = new Map<string, number>();
  let current: string | null = null;
  const progressOf = (messageId: string) => {
    const start = seen.get(messageId);
    return start === undefined ? 1 : (performance.now() - start) / REPLAY_WALL_MS;
  };
  const eligible = (message: MessageRecord) => !message.handshake && (message.attempts.at(-1)?.hops.length ?? 0) > 0;
  const active = (snapshot: EngineSnapshot) => {
    const byService = new Map<string, MessageRecord[]>();
    for (const message of snapshot.messages) {
      if (!eligible(message) || progressOf(message.id) >= 1.35) continue;
      byService.set(message.serviceId, [...(byService.get(message.serviceId) ?? []), message]);
    }
    return [...byService.values()].flatMap((list) => list.slice(-PER_SERVICE));
  };
  return {
    observe(snapshot) {
      const now = performance.now();
      const ids = new Set(snapshot.messages.map((message) => message.id));
      // Stagger first sightings so a burst of new packets does not start in lockstep.
      let offset = 0;
      for (const message of snapshot.messages) {
        if (!eligible(message) || seen.has(message.id)) continue;
        seen.set(message.id, now + offset);
        offset = Math.min(offset + 140, 1500);
      }
      for (const id of seen.keys()) if (!ids.has(id)) seen.delete(id);
    },
    progressOf,
    active,
    followed(snapshot, serviceId) {
      const kept = current ? snapshot.messages.find((message) => message.id === current) : undefined;
      if (kept && (serviceId === null || kept.serviceId === serviceId) && progressOf(kept.id) < 1.25) return kept;
      const candidates = active(snapshot).filter((message) => serviceId === null || message.serviceId === serviceId);
      const next =
        candidates.filter((message) => progressOf(message.id) >= 0 && progressOf(message.id) < 0.5).at(-1) ??
        candidates.at(-1) ??
        snapshot.messages.filter((message) => eligible(message) && (serviceId === null || message.serviceId === serviceId)).at(-1) ??
        null;
      current = next?.id ?? null;
      return next;
    },
  };
}

/** Copernicus catalogue copies reassembled and verified against the published SHA-256 so far. */
export function verifiedFileCount(snapshot: EngineSnapshot): number {
  return snapshot.log.filter((entry) => /= published digest ✓/.test(entry.message)).length;
}

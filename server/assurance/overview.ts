// Live mission overview derived from the authoritative engine at its current
// simulation time: per-service contract verdicts so far, timing and availability
// time series (down-sampled for display) and message outcome counts. Nothing here
// is estimated or decorative; every value is a projection of engine state.

import type { MessageRecord } from '../../shared/domain.ts';
import type { MissionOverview, OverviewIncident, OverviewService, OverviewTiming, OverviewTrafficBucket } from '../../shared/overview.ts';
import { evaluateContracts } from './contracts.ts';
import { computeConsumerImpact } from './impact.ts';
import type { SimulationEngine } from '../simulation/engine.ts';

/** Keeps at most `limit` evenly spaced samples (always including the last one). */
export function downsample<T>(values: T[], limit: number): T[] {
  if (values.length <= limit) return values;
  const step = values.length / limit;
  const result: T[] = [];
  for (let index = 0; index < limit; index++) {
    const value = values[Math.floor(index * step)];
    if (value !== undefined) result.push(value);
  }
  const last = values.at(-1);
  if (last !== undefined && result.at(-1) !== last) result.push(last);
  return result;
}

function quantile(sorted: number[], q: number): number | null {
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return sorted[index] ?? null;
}

/** Buckets service messages by creation time; the bucket width is a whole number of seconds. */
export function trafficBuckets(messages: MessageRecord[], durationS: number, nowS: number, bucketCount = 40): OverviewTrafficBucket[] {
  const width = Math.max(1, Math.ceil(durationS / bucketCount));
  const buckets: OverviewTrafficBucket[] = [];
  const delays: number[][] = [];
  for (let start = 0; start < Math.max(nowS, 0.001) && start < durationS; start += width) {
    buckets.push({
      startS: start,
      endS: Math.min(durationS, start + width),
      delivered: 0,
      lost: 0,
      rejected: 0,
      inFlight: 0,
      p50DelayMs: null,
      p95DelayMs: null,
    });
    delays.push([]);
  }
  for (const message of messages) {
    if (message.fixture !== null) continue;
    const index = Math.floor(message.createdAtMs / 1000 / width);
    const bucket = buckets[index];
    if (!bucket) continue;
    if (message.status === 'accepted') {
      bucket.delivered++;
      if (message.completedAtMs !== null) delays[index]?.push(message.completedAtMs - message.createdAtMs);
    } else if (message.status === 'dropped' || message.status === 'blocked') bucket.lost++;
    else if (message.status === 'rejected') bucket.rejected++;
    else bucket.inFlight++;
  }
  buckets.forEach((bucket, index) => {
    const sorted = (delays[index] ?? []).sort((a, b) => a - b);
    bucket.p50DelayMs = quantile(sorted, 0.5);
    bucket.p95DelayMs = quantile(sorted, 0.95);
  });
  return buckets;
}

export function missionOverview(engine: SimulationEngine, maxPoints = 300): MissionOverview {
  const assessments = evaluateContracts(engine);
  const services: OverviewService[] = assessments.map((assessment) => {
    const samples = engine.availabilitySamples.get(assessment.serviceId) ?? [];
    return {
      serviceId: assessment.serviceId,
      serviceName: assessment.serviceName,
      verdict: assessment.verdict,
      failedRequirements: assessment.requirements.filter((result) => result.status === 'Failed').map((result) => result.label),
      unknownRequirements: assessment.requirements.filter((result) => result.status === 'Unknown').map((result) => result.label),
      offered: assessment.metrics.offered,
      accepted: assessment.metrics.accepted,
      deliveryRatio: assessment.metrics.deliveryRatio,
      communicationAvailability: assessment.metrics.communicationAvailability,
      p95DelayMs: assessment.metrics.p95DelayMs,
      availability: downsample(
        samples.map((sample): [number, 1 | 0 | -1] => [
          sample.timeMs / 1000,
          sample.serviceEligible === null ? -1 : sample.routeExists && sample.serviceEligible ? 1 : 0,
        ]),
        maxPoints,
      ),
    };
  });
  const timing: OverviewTiming[] = engine.scenario.timingReceivers.map((receiver) => {
    const thresholds = engine.scenario.contracts
      .flatMap((contract) => contract.requirements)
      .filter((requirement) => requirement.kind === 'maxTimingUncertainty' && requirement.receiverId === receiver.id)
      .map((requirement) => (requirement.kind === 'maxTimingUncertainty' ? requirement.maxUncertaintyNs : Number.POSITIVE_INFINITY));
    return {
      receiverId: receiver.id,
      thresholdNs: thresholds.length > 0 ? Math.min(...thresholds) : null,
      samples: downsample(
        (engine.timingSamples.get(receiver.id) ?? []).map((sample): [number, number | null, 'locked' | 'holdover' | 'unavailable', number | null] => [
          sample.timeMs / 1000,
          sample.uncertaintyNs,
          sample.mode,
          sample.trueErrorNs,
        ]),
        maxPoints,
      ),
    };
  });
  const all = engine.allMessages();
  const count = (status: string) => all.filter((record) => record.status === status).length;
  const fixtures = all.filter((record) => record.fixture !== null);
  return {
    simTimeS: engine.simTimeMs / 1000,
    durationS: engine.durationMs / 1000,
    services,
    timing,
    messages: {
      created: all.length,
      accepted: count('accepted'),
      rejected: count('rejected'),
      dropped: count('dropped'),
      blocked: count('blocked'),
      inFlight: count('in-flight') + count('queued'),
    },
    fixtures: {
      injected: fixtures.length,
      rejected: fixtures.filter((record) => record.status === 'rejected').length,
      accepted: fixtures.filter((record) => record.status === 'accepted').length,
    },
    handovers: engine.allHandovers().length,
    traffic: trafficBuckets(all, engine.durationMs / 1000, engine.simTimeMs / 1000),
    incidents: startedIncidents(engine),
    consumers: computeConsumerImpact(engine),
  };
}

function startedIncidents(engine: SimulationEngine): OverviewIncident[] {
  return engine
    .incidentTimeline()
    .map(({ incident, active, endedAtMs }) => ({
      id: incident.id,
      name: incident.name,
      type: incident.kind.type,
      startS: incident.startS,
      endS: incident.kind.type === 'protectedMessageFixture' ? incident.startS : endedAtMs !== null ? endedAtMs / 1000 : active ? null : incident.endS,
      active,
    }))
    .sort((a, b) => a.startS - b.startS);
}

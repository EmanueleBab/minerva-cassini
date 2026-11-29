// Service metrics computed from a finished (or paused) engine run. Every value
// is derived from recorded simulation events; values that cannot be derived are
// null and must be shown as unavailable. Definitions: docs/METRICS.md.

import type { MessageRecord } from '../../shared/domain.ts';
import type { SimulationEngine } from '../simulation/engine.ts';

export interface ServiceMetrics {
  serviceId: string;
  /** Non-fixture messages created early enough to complete within the run. */
  offered: number;
  accepted: number;
  acceptedOnTime: number;
  blocked: number;
  dropped: number;
  rejectedGenuine: number;
  incompleteAtEnd: number;
  deliveryRatio: number | null;
  onTimeRatio: number | null;
  meanDelayMs: number | null;
  p95DelayMs: number | null;
  maxDelayMs: number | null;
  meanQueueDurationMs: number | null;
  availabilitySamples: number;
  communicationAvailability: number | null;
  interruptionCount: number;
  longestInterruptionS: number | null;
  totalInterruptionS: number;
  maxRecoveryTimeS: number | null;
  minBottleneckCapacityBitsPerSecond: number | null;
  fixturesInjected: number;
  fixturesRejected: number;
  fixturesAccepted: number;
  replayRejections: number;
  meanCryptographicOverheadBytes: number | null;
  meanMeasuredCryptoMs: number | null;
  allAcceptedAuthenticated: boolean | null;
}

export interface TimingMetrics {
  receiverId: string;
  samples: number;
  unknownSamples: number;
  maxUncertaintyNs: number | null;
  /** Largest simulation ground-truth error (exceeds the estimate only under undetected spoofing). */
  maxTrueErrorNs: number | null;
  holdoverSeconds: number;
  violationsAbove: (thresholdNs: number) => number;
  /** Samples where the receiver believed it met the bound but the true error did not. */
  undetectedViolationsAbove: (thresholdNs: number) => number;
}

function percentile(sorted: number[], fraction: number): number | null {
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1);
  return sorted[Math.max(0, index)] ?? null;
}

function mean(values: number[]): number | null {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function authenticated(record: MessageRecord): boolean {
  const passed = (check: string) => record.security.some((outcome) => outcome.check === check && outcome.result === 'passed');
  return passed('Signature') && passed('AEAD authentication tag') && passed('Replay protection');
}

export function computeServiceMetrics(engine: SimulationEngine, serviceId: string): ServiceMetrics {
  const service = engine.scenario.services.find((candidate) => candidate.id === serviceId);
  if (!service) throw new Error(`Unknown service ${serviceId}`);
  const endMs = engine.simTimeMs;
  const all = engine.allMessages().filter((record) => record.serviceId === serviceId);
  const fixtures = all.filter((record) => record.fixture !== null);
  const genuine = all.filter((record) => record.fixture === null);
  const evaluated = genuine.filter((record) => record.createdAtMs + service.deadlineMs + service.maxQueueMs <= endMs || record.completedAtMs !== null);
  const accepted = evaluated.filter((record) => record.status === 'accepted');
  const onTime = accepted.filter((record) => (record.completedAtMs ?? Number.POSITIVE_INFINITY) <= record.deadlineAtMs);
  const delays = accepted.map((record) => (record.completedAtMs ?? 0) - record.createdAtMs).sort((a, b) => a - b);
  const queuedRecords = evaluated.filter((record) => record.queuedDurationMs > 0);

  const samples = engine.availabilitySamples.get(serviceId) ?? [];
  const available = samples.map((sample) => sample.routeExists && sample.serviceEligible === true);
  const intervals: Array<{ startMs: number; endMs: number }> = [];
  let openStart: number | null = null;
  samples.forEach((sample, index) => {
    const up = available[index] === true;
    if (!up && openStart === null) openStart = sample.timeMs;
    if (up && openStart !== null) {
      intervals.push({ startMs: openStart, endMs: sample.timeMs });
      openStart = null;
    }
  });
  if (openStart !== null) intervals.push({ startMs: openStart, endMs: samples.at(-1)?.timeMs ?? openStart });
  const recoveryTimes = intervals
    .map((interval) => {
      const firstSuccess = accepted.find(
        (record) => record.createdAtMs >= interval.startMs && record.createdAtMs >= interval.endMs && (record.completedAtMs ?? Infinity) <= record.deadlineAtMs,
      );
      return firstSuccess ? ((firstSuccess.completedAtMs ?? 0) - interval.startMs) / 1000 : null;
    })
    .filter((value): value is number => value !== null);
  const capacities = samples.filter((sample) => sample.routeExists).map((sample) => sample.bottleneckCapacityBitsPerSecond);

  return {
    serviceId,
    offered: evaluated.length,
    accepted: accepted.length,
    acceptedOnTime: onTime.length,
    blocked: evaluated.filter((record) => record.status === 'blocked').length,
    dropped: evaluated.filter((record) => record.status === 'dropped').length,
    rejectedGenuine: evaluated.filter((record) => record.status === 'rejected').length,
    incompleteAtEnd: genuine.length - evaluated.length,
    deliveryRatio: evaluated.length === 0 ? null : accepted.length / evaluated.length,
    onTimeRatio: evaluated.length === 0 ? null : onTime.length / evaluated.length,
    meanDelayMs: mean(delays),
    p95DelayMs: percentile(delays, 0.95),
    maxDelayMs: delays.at(-1) ?? null,
    meanQueueDurationMs: mean(queuedRecords.map((record) => record.queuedDurationMs)),
    availabilitySamples: samples.length,
    communicationAvailability: samples.length === 0 ? null : available.filter(Boolean).length / samples.length,
    interruptionCount: intervals.length,
    longestInterruptionS: intervals.length === 0 ? null : Math.max(...intervals.map((interval) => (interval.endMs - interval.startMs) / 1000)),
    totalInterruptionS: intervals.reduce((sum, interval) => sum + (interval.endMs - interval.startMs) / 1000, 0),
    maxRecoveryTimeS: recoveryTimes.length === 0 ? null : Math.max(...recoveryTimes),
    minBottleneckCapacityBitsPerSecond: capacities.length === 0 ? null : Math.min(...capacities),
    fixturesInjected: fixtures.length,
    fixturesRejected: fixtures.filter((record) => record.status === 'rejected').length,
    fixturesAccepted: fixtures.filter((record) => record.status === 'accepted').length,
    replayRejections: all.filter((record) => record.security.some((outcome) => outcome.check === 'Replay protection' && outcome.result === 'failed')).length,
    meanCryptographicOverheadBytes: mean(genuine.filter((record) => record.protectedBytes > 0).map((record) => record.cryptographicOverheadBytes)),
    meanMeasuredCryptoMs: mean(accepted.map((record) => record.processing.reduce((sum, step) => sum + step.measuredMs, 0))),
    allAcceptedAuthenticated: accepted.length === 0 ? null : accepted.every(authenticated),
  };
}

export function computeTimingMetrics(engine: SimulationEngine, receiverId: string): TimingMetrics {
  const samples = engine.timingSamples.get(receiverId) ?? [];
  const known = samples.filter((sample) => sample.uncertaintyNs !== null);
  let holdoverMs = 0;
  for (let index = 1; index < samples.length; index++) {
    const previous = samples[index - 1];
    const current = samples[index];
    if (previous && current && previous.mode === 'holdover') holdoverMs += current.timeMs - previous.timeMs;
  }
  return {
    receiverId,
    samples: samples.length,
    unknownSamples: samples.length - known.length,
    maxUncertaintyNs: known.length === 0 ? null : Math.max(...known.map((sample) => sample.uncertaintyNs ?? 0)),
    maxTrueErrorNs: known.length === 0 ? null : Math.max(...known.map((sample) => sample.trueErrorNs ?? sample.uncertaintyNs ?? 0)),
    holdoverSeconds: holdoverMs / 1000,
    // A sample violates the bound if either the receiver's own estimate or the simulation's ground truth exceeds it.
    violationsAbove: (thresholdNs) => known.filter((sample) => Math.max(sample.uncertaintyNs ?? 0, sample.trueErrorNs ?? 0) > thresholdNs).length,
    undetectedViolationsAbove: (thresholdNs) =>
      known.filter((sample) => (sample.uncertaintyNs ?? 0) <= thresholdNs && (sample.trueErrorNs ?? 0) > thresholdNs).length,
  };
}

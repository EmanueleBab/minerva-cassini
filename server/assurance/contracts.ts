// Space Assurance Contracts: machine-readable acceptance requirements per
// service, evaluated against computed metrics. Results are Passed / Failed /
// Unknown (necessary evidence missing) / Inconclusive (too few samples). No
// aggregate score is produced.

import type { Requirement, ServiceContract } from '../../shared/domain.ts';
import { officialGalileoHealthAt } from '../data/datasets.ts';
import type { SimulationEngine } from '../simulation/engine.ts';
import { computeServiceMetrics, computeTimingMetrics, type ServiceMetrics } from './metrics.ts';

export type RequirementStatus = 'Passed' | 'Failed' | 'Unknown' | 'Inconclusive';

export interface RequirementResult {
  requirement: Requirement;
  label: string;
  status: RequirementStatus;
  explanation: string;
  observed: string;
}

export interface ServiceAssessment {
  serviceId: string;
  serviceName: string;
  verdict: RequirementStatus;
  metrics: ServiceMetrics;
  requirements: RequirementResult[];
}

const percent = (value: number | null) => (value === null ? 'n/a' : `${(value * 100).toFixed(2)} %`);

export function requirementLabel(requirement: Requirement): string {
  switch (requirement.kind) {
    case 'maxDeliveryDelay':
      return `≥ ${percent(requirement.minOnTimeRatio)} delivered within ${requirement.maxDelayMs} ms`;
    case 'minDeliveryRatio':
      return `Delivery ratio ≥ ${percent(requirement.minRatio)}`;
    case 'minCommunicationAvailability':
      return `Communication availability ≥ ${percent(requirement.minRatio)}`;
    case 'maxTimingUncertainty':
      return `${requirement.receiverId} timing uncertainty ≤ ${requirement.maxUncertaintyNs} ns`;
    case 'minCapacity':
      return `Route capacity ≥ ${(requirement.minBitsPerSecond / 1e3).toFixed(0)} kbit/s`;
    case 'requiredAuthentication':
      return 'All accepted messages authenticated';
    case 'requiredCryptoProfile':
      return `Cryptographic profile = ${requirement.profile}`;
    case 'requiredOfficialSatelliteStatus':
      return 'Official Galileo status evidence';
    case 'requiredTerrainEvidence':
      return 'Terrain evidence for ground stations';
    case 'requiredFileIntegrity':
      return 'Copernicus catalogue delivered intact (SHA-256 = published)';
  }
}

function evaluateRequirement(
  requirement: Requirement,
  metrics: ServiceMetrics,
  contract: ServiceContract,
  engine: SimulationEngine,
): Omit<RequirementResult, 'requirement' | 'label'> {
  const tooFew = metrics.offered < contract.minimumSamples;
  switch (requirement.kind) {
    case 'maxDeliveryDelay': {
      if (metrics.onTimeRatio === null) return { status: 'Unknown', explanation: 'No messages offered', observed: 'n/a' };
      const recountOnTime = engine
        .allMessages()
        .filter(
          (record) =>
            record.serviceId === metrics.serviceId &&
            record.fixture === null &&
            record.status === 'accepted' &&
            (record.completedAtMs ?? Infinity) - record.createdAtMs <= requirement.maxDelayMs,
        ).length;
      const ratio = recountOnTime / Math.max(1, metrics.offered);
      const observed = `${percent(Math.min(1, ratio))} within ${requirement.maxDelayMs} ms (p95 ${metrics.p95DelayMs?.toFixed(1) ?? 'n/a'} ms, n=${metrics.offered})`;
      if (tooFew) return { status: 'Inconclusive', explanation: `Only ${metrics.offered} samples (< ${contract.minimumSamples})`, observed };
      return ratio >= requirement.minOnTimeRatio
        ? { status: 'Passed', explanation: 'On-time ratio meets requirement', observed }
        : { status: 'Failed', explanation: `${metrics.blocked} blocked, ${metrics.dropped} dropped, ${metrics.accepted - recountOnTime} late`, observed };
    }
    case 'minDeliveryRatio': {
      if (metrics.deliveryRatio === null) return { status: 'Unknown', explanation: 'No messages offered', observed: 'n/a' };
      const observed = `${percent(metrics.deliveryRatio)} (${metrics.accepted}/${metrics.offered})`;
      if (tooFew) return { status: 'Inconclusive', explanation: `Only ${metrics.offered} samples (< ${contract.minimumSamples})`, observed };
      return metrics.deliveryRatio >= requirement.minRatio
        ? { status: 'Passed', explanation: 'Delivery ratio meets requirement', observed }
        : {
            status: 'Failed',
            explanation: `${metrics.blocked} blocked, ${metrics.dropped} dropped, ${metrics.rejectedGenuine} genuine messages rejected`,
            observed,
          };
    }
    case 'minCommunicationAvailability': {
      if (metrics.communicationAvailability === null) return { status: 'Unknown', explanation: 'No availability samples', observed: 'n/a' };
      const observed = `${percent(metrics.communicationAvailability)} of ${metrics.availabilitySamples} samples; ${metrics.interruptionCount} interruptions, longest ${metrics.longestInterruptionS ?? 0} s`;
      return metrics.communicationAvailability >= requirement.minRatio
        ? { status: 'Passed', explanation: 'Route and service eligibility available often enough', observed }
        : { status: 'Failed', explanation: 'Availability below requirement', observed };
    }
    case 'maxTimingUncertainty': {
      const timing = computeTimingMetrics(engine, requirement.receiverId);
      const violations = timing.violationsAbove(requirement.maxUncertaintyNs);
      const undetected = timing.undetectedViolationsAbove(requirement.maxUncertaintyNs);
      const trueMax =
        timing.maxTrueErrorNs !== null && timing.maxTrueErrorNs !== timing.maxUncertaintyNs ? `, true error max ${timing.maxTrueErrorNs.toFixed(0)} ns` : '';
      const observed = `max ${timing.maxUncertaintyNs?.toFixed(0) ?? 'n/a'} ns${trueMax}; ${violations}/${timing.samples} samples violate; holdover ${timing.holdoverSeconds.toFixed(0)} s`;
      if (violations > 0)
        return {
          status: 'Failed',
          explanation:
            undetected > 0
              ? `${violations} samples above ${requirement.maxUncertaintyNs} ns — ${undetected} of them UNDETECTED (receiver believed it was within bound: spoofing)`
              : `${violations} samples above ${requirement.maxUncertaintyNs} ns`,
          observed,
        };
      if (timing.unknownSamples > 0 || timing.samples === 0)
        return { status: 'Unknown', explanation: `${timing.unknownSamples} samples without a timing estimate`, observed };
      return { status: 'Passed', explanation: 'Uncertainty within bound for all samples', observed };
    }
    case 'minCapacity': {
      if (metrics.minBottleneckCapacityBitsPerSecond === null) return { status: 'Unknown', explanation: 'No route ever existed', observed: 'n/a' };
      const observed = `min ${(metrics.minBottleneckCapacityBitsPerSecond / 1e3).toFixed(0)} kbit/s while routed`;
      return metrics.minBottleneckCapacityBitsPerSecond >= requirement.minBitsPerSecond
        ? { status: 'Passed', explanation: 'Bottleneck capacity always sufficient when routed', observed }
        : { status: 'Failed', explanation: 'Bottleneck capacity dropped below requirement', observed };
    }
    case 'requiredAuthentication': {
      const observed = `${metrics.fixturesRejected}/${metrics.fixturesInjected} fixtures rejected; ${metrics.fixturesAccepted} accepted`;
      if (metrics.fixturesAccepted > 0) return { status: 'Failed', explanation: 'A malformed or unauthorised fixture was accepted', observed };
      if (metrics.allAcceptedAuthenticated === null) return { status: 'Unknown', explanation: 'No accepted messages to evaluate', observed };
      return metrics.allAcceptedAuthenticated
        ? { status: 'Passed', explanation: 'Every accepted message passed signature, replay and AEAD checks', observed }
        : { status: 'Failed', explanation: 'An accepted message lacked a passed authentication check', observed };
    }
    case 'requiredCryptoProfile':
      // A post-quantum requirement is met by the hybrid profile too (it includes ML-KEM and ML-DSA).
      return engine.scenario.cryptoProfile === requirement.profile || (requirement.profile === 'post-quantum' && engine.scenario.cryptoProfile === 'hybrid')
        ? { status: 'Passed', explanation: 'Configured profile provides the required protection', observed: engine.scenario.cryptoProfile }
        : { status: 'Failed', explanation: `Scenario uses ${engine.scenario.cryptoProfile}`, observed: engine.scenario.cryptoProfile };
    case 'requiredOfficialSatelliteStatus': {
      const evidence = officialGalileoHealthAt(engine.datasets, Date.parse(engine.scenario.epochIso));
      return evidence
        ? { status: 'Passed', explanation: 'Contemporaneous official status loaded', observed: `${evidence.size} satellites with status` }
        : { status: 'Unknown', explanation: 'No contemporaneous official Galileo constellation status loaded', observed: 'missing' };
    }
    case 'requiredFileIntegrity': {
      const catalogue = engine.datasets.catalogue;
      if (!catalogue) return { status: 'Unknown', explanation: 'Copernicus catalogue file not loaded: no real file was carried', observed: 'missing' };
      if (!catalogue.matches)
        return {
          status: 'Failed',
          explanation: 'Local catalogue file does not match the published SHA-256; transfers were refused at ingestion',
          observed: `local ${catalogue.calculatedSha256.slice(0, 12)}… ≠ published ${catalogue.publishedSha256.slice(0, 12)}…`,
        };
      const transfers = engine.fileTransfers().filter((transfer) => transfer.transferId.startsWith(`${contract.serviceId}-`));
      const completed = transfers.filter((transfer) => transfer.completedAtMs !== null);
      const corrupt = completed.filter((transfer) => transfer.matchesPublished !== true);
      const observed = `${completed.length - corrupt.length}/${completed.length} reassembled transfers match; ${transfers.length - completed.length} incomplete`;
      if (corrupt.length > 0) return { status: 'Failed', explanation: 'A reassembled file differs from the published digest', observed };
      if (completed.length === 0) return { status: 'Failed', explanation: 'No complete file reached the destination during the run', observed };
      return { status: 'Passed', explanation: `Every reassembled ${catalogue.fileName} equals the original bytes and the published SHA-256`, observed };
    }
    case 'requiredTerrainEvidence': {
      const radioNodes = engine.scenario.groundNodes.filter((node) => node.interfaces.length > 0);
      const missing = radioNodes.filter((node) => !engine.datasets.elevationBySite.has(node.id)).map((node) => node.id);
      return missing.length === 0
        ? { status: 'Passed', explanation: 'Copernicus DEM loaded for every radio site', observed: `${radioNodes.length} sites` }
        : {
            status: 'Unknown',
            explanation: `No elevation data for ${missing.join(', ')} — terrain obstruction not assessed`,
            observed: `${missing.length} sites missing`,
          };
    }
  }
}

export function combineStatuses(statuses: RequirementStatus[]): RequirementStatus {
  if (statuses.includes('Failed')) return 'Failed';
  if (statuses.includes('Unknown')) return 'Unknown';
  if (statuses.includes('Inconclusive')) return 'Inconclusive';
  return 'Passed';
}

export function evaluateContracts(engine: SimulationEngine): ServiceAssessment[] {
  return engine.scenario.contracts.map((contract) => {
    const service = engine.scenario.services.find((candidate) => candidate.id === contract.serviceId);
    const metrics = computeServiceMetrics(engine, contract.serviceId);
    const requirements = contract.requirements.map((requirement) => ({
      requirement,
      label: requirementLabel(requirement),
      ...evaluateRequirement(requirement, metrics, contract, engine),
    }));
    return {
      serviceId: contract.serviceId,
      serviceName: service?.name ?? contract.serviceId,
      verdict: combineStatuses(requirements.map((result) => result.status)),
      metrics,
      requirements,
    };
  });
}

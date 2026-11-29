// Automated resilience assessment. Each configuration variant is applied to the
// same base scenario (same traffic, incidents, environment and seed) and run
// headless through the same SimulationEngine used interactively.

import type { CryptoProfileId, Scenario, ScenarioSatellite } from '../../shared/domain.ts';
import { combineStatuses, evaluateContracts, type RequirementStatus, type ServiceAssessment } from '../assurance/contracts.ts';
import { computeConsumerImpact, type ConsumerImpact } from '../assurance/impact.ts';
import { computeServiceMetrics, computeTimingMetrics } from '../assurance/metrics.ts';
import { detectCryptoCapabilities } from '../cryptography/primitives.ts';
import type { LoadedDatasets } from '../data/datasets.ts';
import { findSharedDependencies } from '../dependencies/dependencyGraph.ts';
import { gpCommunicationConstellation, syntheticPrecipitation } from '../scenarios/defaultScenario.ts';
import { SimulationEngine } from '../simulation/engine.ts';

export interface ConfigurationVariant {
  id: string;
  name: string;
  description: string;
  resourceDifferences: string[];
  overrides: {
    cryptoProfile?: CryptoProfileId;
    enableInterfaces?: string[];
    disableInterfaces?: string[];
    disableNodes?: string[];
    enableTimingReferences?: string[];
    environmentEnabled?: boolean;
    removeNavigationSatellites?: boolean;
    /** Enables Galileo OSNMA authentication on every timing receiver. */
    enableOsnma?: boolean;
    /** Disables OSNMA on every timing receiver (to show what it contributes). */
    disableOsnma?: boolean;
    /** Replaces every precipitation series (e.g. the synthetic heavy-rain stress cell). */
    replacePrecipitation?: Scenario['environment']['precipitation'];
    /** Replaces all communication satellites (e.g. with imported GP geometry). */
    replaceCommunicationSatellites?: ScenarioSatellite[];
  };
}

export const DEFAULT_VARIANTS: ConfigurationVariant[] = [
  {
    id: 'reference',
    name: 'Reference',
    description: 'Ka-band ACM terminal, two gateways with ISL routing, Galileo timing with oscillator holdover, classical cryptography.',
    resourceDifferences: [],
    overrides: {},
  },
  {
    id: 'single-gateway',
    name: 'Single gateway',
    description: 'Reference without Gateway B.',
    resourceDifferences: ['− Gateway B and its backhaul'],
    overrides: { disableNodes: ['GW-B'] },
  },
  {
    id: 'dual-band',
    name: 'Ku fallback terminal',
    description: 'Reference plus a Ku-band interface on the user terminal (environment-aware band adaptation).',
    resourceDifferences: ['+ dual-band Ka/Ku terminal'],
    overrides: { enableInterfaces: ['UT-TURIN/ku'] },
  },
  {
    id: 'timing-backup',
    name: 'Independent timing backup',
    description: 'Reference plus an independent terrestrial time source at the Turin site.',
    resourceDifferences: ['+ independent time source (shares Turin site power)'],
    overrides: { enableTimingReferences: ['REF-INDEPENDENT'] },
  },
  {
    id: 'osnma',
    name: 'OSNMA-enabled timing receiver',
    description:
      'Reference with Galileo OSNMA navigation-message authentication on the Turin timing receiver: forged navigation data fails TESLA verification when the next key is disclosed (30–60 s later) and is then rejected.',
    resourceDifferences: ['+ OSNMA authentication on RX-TURIN'],
    overrides: { enableOsnma: true },
  },
  {
    id: 'post-quantum',
    name: 'Post-quantum profile',
    description: 'Reference with ML-KEM-768 session provisioning and ML-DSA-65 signatures.',
    resourceDifferences: ['+ ML-DSA-65 signatures (3309 B per message)'],
    overrides: { cryptoProfile: 'post-quantum' },
  },
  {
    id: 'hybrid',
    name: 'Hybrid profile (classical + PQ)',
    description: 'Reference with X25519+ML-KEM-768 key establishment and Ed25519+ML-DSA-65 dual signatures — the usual transition path.',
    resourceDifferences: ['+ hybrid Ed25519+ML-DSA-65 signatures'],
    overrides: { cryptoProfile: 'hybrid' },
  },
  {
    id: 'combined',
    name: 'Combined defensive configuration',
    description: 'Ku fallback terminal, independent timing backup, OSNMA and post-quantum profile.',
    resourceDifferences: ['+ dual-band terminal', '+ independent time source', '+ OSNMA', '+ ML-DSA-65 signatures'],
    overrides: { enableInterfaces: ['UT-TURIN/ku'], enableTimingReferences: ['REF-INDEPENDENT'], enableOsnma: true, cryptoProfile: 'post-quantum' },
  },
];

/** Default configurations plus, when CelesTrak GP data is loaded, the reference on real LEO geometry. */
/** Configurations for the world-scale scenario (its reference already runs OSNMA at Fucino). */
export const WORLD_VARIANTS: ConfigurationVariant[] = [
  {
    id: 'reference',
    name: 'Reference',
    description: 'Real sites and OneWeb orbits, fictional optical ISLs, OSNMA at Fucino, classical cryptography.',
    resourceDifferences: [],
    overrides: {},
  },
  {
    id: 'no-osnma',
    name: 'Without OSNMA',
    description: 'Reference with OSNMA navigation-message authentication switched off at the Fucino timing receiver.',
    resourceDifferences: ['− OSNMA on RX-FUCINO'],
    overrides: { disableOsnma: true },
  },
  {
    id: 'timing-backup',
    name: 'Independent timing backup',
    description: 'Reference plus an independent terrestrial time source at Fucino.',
    resourceDifferences: ['+ independent time source at Fucino'],
    overrides: { enableTimingReferences: ['REF-INDEPENDENT'] },
  },
  {
    id: 'post-quantum',
    name: 'Post-quantum profile',
    description: 'Reference with ML-KEM-768 session provisioning and ML-DSA-65 signatures.',
    resourceDifferences: ['+ ML-DSA-65 signatures (3309 B per message)'],
    overrides: { cryptoProfile: 'post-quantum' },
  },
  {
    id: 'combined',
    name: 'Combined defensive configuration',
    description: 'Independent timing backup and post-quantum profile together.',
    resourceDifferences: ['+ independent time source', '+ post-quantum profile'],
    overrides: { enableTimingReferences: ['REF-INDEPENDENT'], cryptoProfile: 'post-quantum' },
  },
];

export function buildVariants(base: Scenario, datasets: LoadedDatasets): ConfigurationVariant[] {
  if (base.id === 'world-ground-segment-resilience') return [...WORLD_VARIANTS];
  const variants = [...DEFAULT_VARIANTS];
  // When official ERA5 precipitation replaces the synthetic rain cell, the cell stays available as an
  // explicitly synthetic stress test, so heavy-rain behaviour can still be assessed.
  if (base.environment.precipitation.some((series) => series.provenance !== 'Synthetic')) {
    variants.push({
      id: 'synthetic-heavy-rain',
      name: 'Synthetic heavy-rain stress test',
      description:
        'Reference with the official precipitation replaced by the synthetic rain cell (GW-A peak 55 mm/h from T+90 s, Turin peak 50 mm/h from T+240 s, GW-B dry). Synthetic weather, not an observation.',
      resourceDifferences: ['official ERA5 precipitation → synthetic 50–55 mm/h rain cell'],
      overrides: { replacePrecipitation: syntheticPrecipitation(base.epochIso) },
    });
  }
  const gp = gpCommunicationConstellation(datasets, base.epochIso);
  if (!gp || gp.satellites.length === 0) return variants;
  return [
    ...variants,
    {
      id: 'real-leo-geometry',
      name: 'Real LEO geometry (CelesTrak GP)',
      description: `Reference with the synthetic LEO/MEO constellations replaced by ${gp.satellites.length} OneWeb element sets propagated with SGP4. Orbits are real; payload parameters are the fictional MINERVA template; no inter-satellite links.`,
      resourceDifferences: [`synthetic Walker LEO/MEO → ${gp.satellites.length} SGP4 satellites (no ISL)`],
      overrides: { replaceCommunicationSatellites: gp.satellites },
    },
  ];
}

export function applyVariant(base: Scenario, variant: ConfigurationVariant): Scenario {
  const scenario = structuredClone(base);
  const { overrides } = variant;
  if (overrides.cryptoProfile) scenario.cryptoProfile = overrides.cryptoProfile;
  for (const node of scenario.groundNodes) {
    if (overrides.disableNodes?.includes(node.id)) node.enabled = false;
    for (const radio of node.interfaces) {
      if (overrides.enableInterfaces?.includes(radio.id)) radio.enabled = true;
      if (overrides.disableInterfaces?.includes(radio.id)) radio.enabled = false;
    }
  }
  for (const receiver of scenario.timingReceivers) {
    for (const reference of receiver.references) if (overrides.enableTimingReferences?.includes(reference.id)) reference.enabled = true;
  }
  if (overrides.environmentEnabled !== undefined) scenario.environment.enabled = overrides.environmentEnabled;
  if (overrides.enableOsnma) for (const receiver of scenario.timingReceivers) receiver.osnmaEnabled = true;
  if (overrides.disableOsnma) for (const receiver of scenario.timingReceivers) receiver.osnmaEnabled = false;
  if (overrides.removeNavigationSatellites) scenario.satellites = scenario.satellites.filter((satellite) => satellite.role !== 'navigation');
  if (overrides.replacePrecipitation) scenario.environment.precipitation = structuredClone(overrides.replacePrecipitation);
  if (overrides.replaceCommunicationSatellites) {
    scenario.satellites = [
      ...structuredClone(overrides.replaceCommunicationSatellites),
      ...scenario.satellites.filter((satellite) => satellite.role !== 'communication'),
    ];
  }
  return scenario;
}

export interface VariantResult {
  variant: ConfigurationVariant;
  status: 'completed' | 'unavailable';
  unavailableReason: string | null;
  verdict: RequirementStatus | null;
  services: ServiceAssessment[];
  timing: Array<{ receiverId: string; maxUncertaintyNs: number | null; maxTrueErrorNs: number | null; holdoverSeconds: number; unknownSamples: number }>;
  handoverCount: number;
  consumers: ConsumerImpact[];
  wallClockMs: number;
}

export interface AssessmentReport {
  scenarioId: string;
  scenarioName: string;
  epochIso: string;
  seed: number;
  durationS: number;
  runtime: string;
  generatedAtIso: string;
  variants: VariantResult[];
  sharedDependencyFindings: ReturnType<typeof findSharedDependencies>;
  observations: string[];
}

export function runVariant(base: Scenario, variant: ConfigurationVariant, datasets: LoadedDatasets): VariantResult {
  const started = performance.now();
  const scenario = applyVariant(base, variant);
  if (scenario.cryptoProfile !== 'classical' && !detectCryptoCapabilities().postQuantum) {
    return {
      variant,
      status: 'unavailable',
      unavailableReason: detectCryptoCapabilities().postQuantumReason,
      verdict: null,
      services: [],
      timing: [],
      handoverCount: 0,
      consumers: [],
      wallClockMs: 0,
    };
  }
  const engine = new SimulationEngine(scenario, { datasets });
  engine.runToEnd();
  const services = evaluateContracts(engine);
  return {
    variant,
    status: 'completed',
    unavailableReason: null,
    verdict: combineStatuses(services.map((service) => service.verdict)),
    services,
    timing: scenario.timingReceivers.map((receiver) => {
      const metrics = computeTimingMetrics(engine, receiver.id);
      return {
        receiverId: receiver.id,
        maxUncertaintyNs: metrics.maxUncertaintyNs,
        maxTrueErrorNs: metrics.maxTrueErrorNs,
        holdoverSeconds: metrics.holdoverSeconds,
        unknownSamples: metrics.unknownSamples,
      };
    }),
    handoverCount: engine.allHandovers().length,
    consumers: computeConsumerImpact(engine),
    wallClockMs: performance.now() - started,
  };
}

/** Plain-language observations derived strictly from the computed results. */
function deriveObservations(results: VariantResult[]): string[] {
  const observations: string[] = [];
  const reference = results.find((result) => result.variant.id === 'reference' && result.status === 'completed');
  if (!reference) return ['Reference configuration did not complete; no comparison possible.'];
  for (const result of results) {
    if (result === reference) continue;
    if (result.status !== 'completed') {
      observations.push(`${result.variant.name}: not evaluated — ${result.unavailableReason ?? 'unavailable'}.`);
      continue;
    }
    const changes: string[] = [];
    for (const service of result.services) {
      const baseline = reference.services.find((candidate) => candidate.serviceId === service.serviceId);
      if (!baseline) continue;
      for (const [index, requirement] of service.requirements.entries()) {
        const before = baseline.requirements[index];
        if (before && before.status !== requirement.status)
          changes.push(`${service.serviceName} “${requirement.label}” ${before.status} → ${requirement.status}`);
      }
      const deltaDelivery = (service.metrics.deliveryRatio ?? 0) - (baseline.metrics.deliveryRatio ?? 0);
      if (Math.abs(deltaDelivery) >= 0.005) changes.push(`${service.serviceName} delivery ${(deltaDelivery * 100).toFixed(1)} pp`);
      const overheadBefore = baseline.metrics.meanCryptographicOverheadBytes;
      const overheadAfter = service.metrics.meanCryptographicOverheadBytes;
      if (overheadBefore !== null && overheadAfter !== null && overheadAfter > overheadBefore * 1.5) {
        changes.push(`${service.serviceName} cryptographic overhead ${overheadBefore.toFixed(0)} → ${overheadAfter.toFixed(0)} B/message`);
      }
    }
    observations.push(
      changes.length === 0
        ? `${result.variant.name}: no change in any requirement outcome compared with Reference (additional resources did not improve results in this scenario).`
        : `${result.variant.name}: ${changes.join('; ')}.`,
    );
  }
  return observations;
}

export function runAssessment(base: Scenario, datasets: LoadedDatasets, variants: ConfigurationVariant[] = buildVariants(base, datasets)): AssessmentReport {
  const results = variants.map((variant) => runVariant(base, variant, datasets));
  return {
    scenarioId: base.id,
    scenarioName: base.name,
    epochIso: base.epochIso,
    seed: base.seed,
    durationS: base.durationS,
    runtime: `${process.version} / OpenSSL ${process.versions.openssl ?? '?'}`,
    generatedAtIso: new Date().toISOString(),
    variants: results,
    sharedDependencyFindings: findSharedDependencies(base.conditions),
    observations: deriveObservations(results),
  };
}

export interface DataSourceContribution {
  sourceId: string;
  description: string;
  status: 'evaluated' | 'not-loaded';
  changes: string[];
}

/** Ablation: re-runs the reference with one input removed at a time and reports what changes. */
export function evaluateDataSourceContributions(base: Scenario, datasets: LoadedDatasets): DataSourceContribution[] {
  const runMetrics = (scenario: Scenario, data: LoadedDatasets = datasets) => {
    const engine = new SimulationEngine(scenario, { datasets: data });
    engine.runToEnd();
    return {
      services: scenario.services.map((service) => computeServiceMetrics(engine, service.id)),
      timing: scenario.timingReceivers.map((receiver) => computeTimingMetrics(engine, receiver.id)),
      verdicts: evaluateContracts(engine).map((assessment) => ({
        serviceId: assessment.serviceId,
        verdict: assessment.verdict,
        requirements: assessment.requirements.map((result) => ({ label: result.label, status: result.status })),
      })),
    };
  };
  const reference = runMetrics(base);
  const compare = (label: string, candidate: ReturnType<typeof runMetrics>): string[] => {
    const changes: string[] = [];
    candidate.verdicts.forEach((verdict, index) => {
      const before = reference.verdicts[index];
      if (before && before.verdict !== verdict.verdict) changes.push(`${verdict.serviceId}: contract ${before.verdict} → ${verdict.verdict}`);
      verdict.requirements.forEach((requirement, requirementIndex) => {
        const previous = before?.requirements[requirementIndex];
        if (previous && previous.status !== requirement.status)
          changes.push(`${verdict.serviceId} “${requirement.label}” ${previous.status} → ${requirement.status}`);
      });
    });
    candidate.services.forEach((service, index) => {
      const before = reference.services[index];
      if (!before) return;
      if (before.accepted !== service.accepted) changes.push(`${service.serviceId}: accepted ${before.accepted} → ${service.accepted}`);
      if (before.communicationAvailability !== service.communicationAvailability) {
        changes.push(
          `${service.serviceId}: availability ${((before.communicationAvailability ?? 0) * 100).toFixed(1)} % → ${((service.communicationAvailability ?? 0) * 100).toFixed(1)} %`,
        );
      }
    });
    candidate.timing.forEach((timing, index) => {
      const before = reference.timing[index];
      if (before && before.maxUncertaintyNs !== timing.maxUncertaintyNs)
        changes.push(
          `${timing.receiverId}: max uncertainty ${before.maxUncertaintyNs?.toFixed(0) ?? 'n/a'} → ${timing.maxUncertaintyNs?.toFixed(0) ?? 'n/a'} ns`,
        );
    });
    return changes.length === 0 ? [`${label}: no outcome change`] : changes;
  };

  const precipitationSources = [...new Set(base.environment.precipitation.map((series) => `${series.sourceId} (${series.provenance})`))];
  const navigationSource = base.satellites.find((satellite) => satellite.role === 'navigation');
  return [
    {
      sourceId: 'precipitation',
      description: `Precipitation inputs: ${precipitationSources.join(', ')}`,
      status: 'evaluated',
      changes: compare(
        'without precipitation',
        runMetrics(applyVariant(base, { id: 'ablate-env', name: '', description: '', resourceDifferences: [], overrides: { environmentEnabled: false } })),
      ),
    },
    {
      sourceId: 'galileo-geometry',
      description: `Galileo geometry: ${navigationSource ? `${navigationSource.sourceId} (${navigationSource.provenance})` : 'none'}`,
      status: navigationSource ? 'evaluated' : 'not-loaded',
      changes: navigationSource
        ? compare(
            'without Galileo geometry',
            runMetrics(
              applyVariant(base, { id: 'ablate-gal', name: '', description: '', resourceDifferences: [], overrides: { removeNavigationSatellites: true } }),
            ),
          )
        : [],
    },
    // Each official dataset removed on its own (scenario unchanged, evidence withdrawn).
    ...[
      {
        sourceId: 'galileo-status',
        loaded: datasets.galileoStatus !== null,
        description: 'GSC constellation status',
        without: { ...datasets, galileoStatus: null },
      },
      { sourceId: 'galileo-nagu', loaded: datasets.nagu !== null, description: 'GSC NAGU notices', without: { ...datasets, nagu: null, naguWindows: [] } },
      {
        sourceId: 'epn-tori',
        loaded: datasets.receiverObservations !== null,
        description: 'EPN TORI00ITA recorded observations',
        without: { ...datasets, receiverObservations: null },
      },
      {
        sourceId: 'copernicus-dem',
        loaded: datasets.elevationBySite.size > 0,
        description: 'Copernicus DEM terrain',
        without: { ...datasets, elevationBySite: new Map() },
      },
    ]
      .filter((entry) => entry.loaded)
      .map((entry) => ({
        sourceId: entry.sourceId,
        description: `${entry.description} (official)`,
        status: 'evaluated' as const,
        changes: compare(`without ${entry.description}`, runMetrics(base, entry.without)),
      })),
    ...datasets.descriptors
      .filter((descriptor) => descriptor.status !== 'Imported')
      .map((descriptor) => ({
        sourceId: descriptor.id,
        description: descriptor.sourceName,
        status: 'not-loaded' as const,
        changes: [`${descriptor.status}: ${descriptor.statusDetail}`],
      })),
  ];
}

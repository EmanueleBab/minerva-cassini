// Robustness check: a single deterministic run can hinge on small timing details
// (e.g. which satellite is above the mask at the instant an incident starts). This
// re-runs a configuration with different seeds and incident times jittered by up to
// ±jitterS, and reports how often each service contract passes.

import type { Scenario } from '../../shared/domain.ts';
import { evaluateContracts } from '../assurance/contracts.ts';
import type { LoadedDatasets } from '../data/datasets.ts';
import { SimulationEngine } from '../simulation/engine.ts';
import { applyVariant, type ConfigurationVariant } from './runner.ts';

export interface RobustnessResult {
  variantId: string;
  variantName: string;
  runs: number;
  jitterS: number;
  services: Array<{ serviceId: string; serviceName: string; passed: number; failed: number; unknown: number }>;
  allContractsMetRuns: number;
}

/** Deterministic PRNG (mulberry32) so a robustness check is itself reproducible. */
function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function perturb(base: Scenario, run: number, jitterS: number): Scenario {
  const scenario = structuredClone(base);
  const random = prng(base.seed * 7919 + run);
  scenario.seed = base.seed + run;
  if (run === 0) return scenario; // run 0 is the nominal scenario
  for (const incident of scenario.incidents) {
    const shift = Math.round((random() * 2 - 1) * jitterS);
    const startS = Math.min(Math.max(0, incident.startS + shift), scenario.durationS - 1);
    incident.endS = incident.endS === null ? null : Math.min(scenario.durationS, Math.max(startS + 1, incident.endS + shift));
    incident.startS = startS;
  }
  return scenario;
}

export function runRobustness(base: Scenario, variant: ConfigurationVariant, datasets: LoadedDatasets, runs = 6, jitterS = 30): RobustnessResult {
  const tallies = new Map<string, { serviceName: string; passed: number; failed: number; unknown: number }>();
  let allContractsMetRuns = 0;
  for (let run = 0; run < runs; run++) {
    const engine = new SimulationEngine(applyVariant(perturb(base, run, jitterS), variant), { datasets });
    engine.runToEnd();
    const assessments = evaluateContracts(engine);
    if (assessments.every((assessment) => assessment.verdict === 'Passed')) allContractsMetRuns++;
    for (const assessment of assessments) {
      const tally = tallies.get(assessment.serviceId) ?? { serviceName: assessment.serviceName, passed: 0, failed: 0, unknown: 0 };
      if (assessment.verdict === 'Passed') tally.passed++;
      else if (assessment.verdict === 'Failed') tally.failed++;
      else tally.unknown++;
      tallies.set(assessment.serviceId, tally);
    }
  }
  return {
    variantId: variant.id,
    variantName: variant.name,
    runs,
    jitterS,
    services: [...tallies].map(([serviceId, tally]) => ({ serviceId, ...tally })),
    allContractsMetRuns,
  };
}

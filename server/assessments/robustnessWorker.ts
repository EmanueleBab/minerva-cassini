// Runs the robustness check off the HTTP event loop (same engine as everything else).

import { parentPort, workerData } from 'node:worker_threads';
import type { Scenario } from '../../shared/domain.ts';
import { loadDatasets } from '../data/datasets.ts';
import { runRobustness } from './robustness.ts';
import { buildVariants } from './runner.ts';

interface Input {
  scenario: Scenario;
  dataDirectory: string;
  siteNodeIds: string[];
  variantIds: string[];
  runs: number;
}

const input = workerData as Input;
try {
  const datasets = loadDatasets(input.dataDirectory, input.siteNodeIds);
  const variants = buildVariants(input.scenario, datasets).filter((variant) => input.variantIds.includes(variant.id));
  const results = variants.map((variant) => runRobustness(input.scenario, variant, datasets, input.runs));
  parentPort?.postMessage({ ok: true, results });
} catch (error) {
  parentPort?.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) });
}

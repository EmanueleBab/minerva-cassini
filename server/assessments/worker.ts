// Runs the automated assessment off the HTTP event loop. Uses the same engine.

import { parentPort, workerData } from 'node:worker_threads';
import type { Scenario } from '../../shared/domain.ts';
import { loadDatasets } from '../data/datasets.ts';
import { renderEvidencePackHtml } from './evidencePack.ts';
import { renderAssessmentMarkdown } from './report.ts';
import { evaluateDataSourceContributions, runAssessment } from './runner.ts';

interface WorkerInput {
  scenario: Scenario;
  dataDirectory: string;
  siteNodeIds: string[];
}

const input = workerData as WorkerInput;
try {
  const datasets = loadDatasets(input.dataDirectory, input.siteNodeIds);
  const report = runAssessment(input.scenario, datasets);
  const contributions = evaluateDataSourceContributions(input.scenario, datasets);
  parentPort?.postMessage({
    ok: true,
    report,
    contributions,
    markdown: renderAssessmentMarkdown(report, datasets.descriptors, contributions),
    evidenceHtml: renderEvidencePackHtml(report, input.scenario, datasets.descriptors, contributions),
  });
} catch (error) {
  parentPort?.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) });
}

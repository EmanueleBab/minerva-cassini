// Headless assessment: `npm run assess [-- --out report.md] [-- --benchmark]`.
// Runs every default configuration variant through the authoritative engine.

import { renderEvidencePackHtml } from '../server/assessments/evidencePack.ts';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { renderAssessmentMarkdown } from '../server/assessments/report.ts';
import { evaluateDataSourceContributions, runAssessment } from '../server/assessments/runner.ts';
import { detectCryptoCapabilities } from '../server/cryptography/primitives.ts';
import { establishSession, protectMessage, type ReplayWindow, verifyProtectedMessage } from '../server/cryptography/protectedMessage.ts';
import { loadDatasets } from '../server/data/datasets.ts';
import { createDefaultScenario } from '../server/scenarios/defaultScenario.ts';
import { IdentityRegistry } from '../server/security/identity.ts';

const args = process.argv.slice(2);
const root = join(import.meta.dirname, '..');

if (args.includes('--benchmark')) {
  // Median protect/verify time per profile; copy into scenario.modelledCryptoProcessingMs to recalibrate.
  const capabilities = detectCryptoCapabilities();
  for (const profile of capabilities.postQuantum ? (['classical', 'post-quantum', 'hybrid'] as const) : (['classical'] as const)) {
    const registry = new IdentityRegistry(profile, [
      { id: 'a', nodeId: 'a', status: 'trusted', permittedServiceIds: ['s'] },
      { id: 'b', nodeId: 'b', status: 'trusted', permittedServiceIds: [] },
    ]);
    const session = establishSession(registry, 'bench', 'a', 'b');
    const signer = registry.get('a');
    if (!signer) throw new Error('benchmark identity missing');
    const protectTimes: number[] = [];
    const verifyTimes: number[] = [];
    const context = { recipientIdentityId: 'b', registry, sessions: new Map([[session.id, session]]), replayWindows: new Map<string, ReplayWindow>() };
    for (let index = 0; index < 500; index++) {
      const started = performance.now();
      const message = protectMessage(
        session,
        signer,
        { messageId: `m${index}`, senderId: 'a', recipientId: 'b', serviceId: 's', createdAtSimMs: 0, payloadType: 'x' },
        Buffer.alloc(256),
      );
      protectTimes.push(performance.now() - started);
      const verifyStarted = performance.now();
      verifyProtectedMessage(message.bytes, context);
      verifyTimes.push(performance.now() - verifyStarted);
    }
    const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
    console.log(`${profile}: protect ${median(protectTimes).toFixed(3)} ms, verify ${median(verifyTimes).toFixed(3)} ms (median of 500, ${process.version})`);
  }
  process.exit(0);
}

const datasets = loadDatasets(join(root, 'data'), ['UT-TURIN', 'GW-A', 'GW-B']);
const scenario = createDefaultScenario(datasets);
const report = runAssessment(scenario, datasets);
const contributions = evaluateDataSourceContributions(scenario, datasets);
const markdown = renderAssessmentMarkdown(report, datasets.descriptors, contributions);
const evidenceIndex = args.indexOf('--evidence');
const evidencePath = evidenceIndex >= 0 ? args[evidenceIndex + 1] : undefined;
if (evidencePath) {
  writeFileSync(evidencePath, renderEvidencePackHtml(report, scenario, datasets.descriptors, contributions));
  console.log(`Evidence pack written to ${evidencePath}`);
}
const outIndex = args.indexOf('--out');
const outPath = outIndex >= 0 ? args[outIndex + 1] : undefined;
if (outPath) {
  writeFileSync(outPath, markdown);
  console.log(`Report written to ${outPath}`);
} else {
  console.log(markdown);
}

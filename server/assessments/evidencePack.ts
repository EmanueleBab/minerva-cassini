// Self-contained, printable HTML "evidence pack": the assessment results arranged
// as supporting evidence for a NIS2 / EU Space Act style risk assessment. It is a
// presentation of computed results only — not a compliance certification.

import type { Scenario } from '../../shared/domain.ts';
import type { DatasetDescriptor } from '../data/datasets.ts';
import type { AssessmentReport, DataSourceContribution, VariantResult } from './runner.ts';

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

type Coverage = 'Supported' | 'Partial' | 'Not covered';

interface MeasureRow {
  ref: string;
  measure: string;
  coverage: Coverage;
  evidence: (report: AssessmentReport, scenario: Scenario) => string;
}

// Directive (EU) 2022/2555 (NIS2), Article 21(2) — cybersecurity risk-management measures (summarised).
const NIS2_MEASURES: MeasureRow[] = [
  {
    ref: '21(2)(a)',
    measure: 'Policies on risk analysis and information system security',
    coverage: 'Supported',
    evidence: (report, scenario) =>
      `Service contracts for ${scenario.services.length} services evaluated across ${report.variants.length} configurations; dependency graph with ${scenario.conditions.length} conditions and ${report.sharedDependencyFindings.length} common-cause finding(s).`,
  },
  {
    ref: '21(2)(b)',
    measure: 'Incident handling',
    coverage: 'Partial',
    evidence: (_report, scenario) =>
      `${scenario.incidents.length} scheduled incidents exercised (outages, receiver degradation, spoofing, protected-message attacks); detection and rejection traced per message. Organisational response procedures are out of scope.`,
  },
  {
    ref: '21(2)(c)',
    measure: 'Business continuity, backup management, disaster recovery, crisis management',
    coverage: 'Supported',
    evidence: (report) => {
      const best = report.variants.filter((variant) => variant.verdict === 'Passed').map((variant) => variant.variant.name);
      return `Redundancy options compared on identical conditions (second gateway, Ku fallback, timing backup, OSNMA). Configurations meeting every contract: ${best.length > 0 ? best.join(', ') : 'none'}. Downstream downtime quantified per critical function.`;
    },
  },
  {
    ref: '21(2)(d)',
    measure: 'Supply-chain security',
    coverage: 'Partial',
    evidence: () => 'Common-cause analysis exposes shared dependencies (e.g. site power, shared backhaul); supplier assessment itself is out of scope.',
  },
  {
    ref: '21(2)(e)',
    measure: 'Security in acquisition, development and maintenance; vulnerability handling',
    coverage: 'Not covered',
    evidence: () => 'Architecture-level simulation; no software vulnerability management.',
  },
  {
    ref: '21(2)(f)',
    measure: 'Assessing the effectiveness of risk-management measures',
    coverage: 'Supported',
    evidence: (report) => `Every measure is evaluated by re-running the same scenario with and without it; observations: ${report.observations.length}.`,
  },
  {
    ref: '21(2)(g)',
    measure: 'Basic cyber hygiene and training',
    coverage: 'Partial',
    evidence: () => 'Usable as an exercise environment (incidents, packet-level traces); no training records.',
  },
  {
    ref: '21(2)(h)',
    measure: 'Cryptography and encryption',
    coverage: 'Supported',
    evidence: () =>
      'Real AES-256-GCM, Ed25519, X25519, ML-KEM-768 and ML-DSA-65; tampering, replay, forged and revoked identities rejected; post-quantum overhead measured per service.',
  },
  {
    ref: '21(2)(i)',
    measure: 'HR security, access control policies, asset management',
    coverage: 'Partial',
    evidence: (_report, scenario) =>
      `Identity registry with trusted/restricted/revoked identities (${scenario.identities.length}); service-level access policy enforced at the destination. HR security out of scope.`,
  },
  {
    ref: '21(2)(j)',
    measure: 'MFA / continuous authentication, secured communications and emergency communication systems',
    coverage: 'Partial',
    evidence: () => 'Every message is signed and encrypted end to end over the satellite path; MFA not modelled.',
  },
];

const icon = (status: string | null) => (status === 'Passed' ? '✓' : status === 'Failed' ? '✕' : status === null ? '—' : '?');

function matrix(report: AssessmentReport): string {
  const completed = report.variants.filter((variant) => variant.status === 'completed');
  const services = completed[0]?.services ?? [];
  const head = `<tr><th>Configuration</th>${services.map((service) => `<th>${escapeHtml(service.serviceName)}</th>`).join('')}<th>Critical-function downtime</th></tr>`;
  const rows = report.variants
    .map((variant: VariantResult) => {
      const downtime = variant.consumers.reduce((sum, consumer) => sum + consumer.downtimeS, 0);
      const cells = variant.services
        .map((service) => {
          const ratio = service.metrics.deliveryRatio;
          return `<td class="cell ${service.verdict}">${icon(service.verdict)} ${ratio === null ? '' : `${(ratio * 100).toFixed(1)}%`}</td>`;
        })
        .join('');
      return `<tr><th class="config ${variant.verdict === 'Passed' ? 'best' : ''}">${escapeHtml(variant.variant.name)}<div class="diff">${escapeHtml(variant.variant.resourceDifferences.join(', ') || 'baseline')}</div></th>${cells}<td class="num">${downtime.toFixed(0)} s</td></tr>`;
    })
    .join('');
  return `<table class="matrix"><thead>${head}</thead><tbody>${rows}</tbody></table>`;
}

export function renderEvidencePackHtml(
  report: AssessmentReport,
  scenario: Scenario,
  datasets: DatasetDescriptor[],
  contributions: DataSourceContribution[] | null,
): string {
  const reference = report.variants.find((variant) => variant.variant.id === 'reference');
  const failing = reference?.services.filter((service) => service.verdict !== 'Passed') ?? [];
  const best = report.variants.filter((variant) => variant.verdict === 'Passed');
  const imported = datasets.filter((descriptor) => descriptor.status === 'Imported');
  const impact = (reference?.consumers ?? [])
    .map(
      (consumer) =>
        `<tr><td>${escapeHtml(consumer.name)}</td><td>${consumer.sector}</td><td class="num">${consumer.downtimeS.toFixed(0)} s</td><td class="num">${consumer.outages}</td><td>${consumer.exposureEur === null ? 'cost not supplied' : `€${consumer.exposureEur.toFixed(0)}`}</td></tr>`,
    )
    .join('');
  const measures = NIS2_MEASURES.map(
    (row) =>
      `<tr><td class="mono">${row.ref}</td><td>${escapeHtml(row.measure)}</td><td><span class="cov ${row.coverage.replace(' ', '-')}">${row.coverage}</span></td><td>${escapeHtml(row.evidence(report, scenario))}</td></tr>`,
  ).join('');
  const sources = imported
    .map(
      (descriptor) =>
        `<li><strong>${escapeHtml(descriptor.sourceName)}</strong> — ${escapeHtml(descriptor.statusDetail)}${descriptor.retrievalDate ? `, retrieved ${escapeHtml(descriptor.retrievalDate)}` : ''}</li>`,
    )
    .join('');
  const ablation = (contributions ?? [])
    .filter((entry) => entry.status === 'evaluated')
    .map((entry) => `<li>${escapeHtml(entry.description)}: ${escapeHtml(entry.changes.join('; '))}</li>`)
    .join('');

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>MINERVA evidence pack — ${escapeHtml(scenario.name)}</title>
<style>
:root { --ink:#16202a; --muted:#5b6672; --line:#d9dee4; --ok:#2f8f57; --bad:#c2453a; --unk:#7a62c0; --accent:#1f6fb2; }
* { box-sizing: border-box; } body { font: 14px/1.5 'Segoe UI', system-ui, sans-serif; color: var(--ink); margin: 0; background: #f6f7f9; }
main { max-width: 1100px; margin: 0 auto; padding: 32px 28px 60px; background: #fff; }
header { border-bottom: 3px solid var(--accent); padding-bottom: 12px; margin-bottom: 20px; }
h1 { margin: 0; font-size: 24px; } h2 { font-size: 17px; margin: 28px 0 8px; border-bottom: 1px solid var(--line); padding-bottom: 4px; }
.sub { color: var(--muted); } .mono { font-family: Consolas, monospace; } .num { text-align: right; font-variant-numeric: tabular-nums; }
.kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin: 16px 0; }
.kpi { border: 1px solid var(--line); border-left: 4px solid var(--accent); padding: 10px 12px; } .kpi b { display: block; font-size: 22px; }
table { border-collapse: collapse; width: 100%; margin: 8px 0; } th, td { border: 1px solid var(--line); padding: 6px 8px; text-align: left; vertical-align: top; }
thead th { background: #eef1f4; font-size: 12px; }
.matrix td.cell { text-align: center; font-weight: 600; } .cell.Passed { background: #e3f3e9; color: var(--ok); } .cell.Failed { background: #fbe6e4; color: var(--bad); } .cell.Unknown, .cell.Inconclusive { background: #eee9f8; color: var(--unk); }
th.config { font-weight: 600; } th.config.best { box-shadow: inset 4px 0 0 var(--ok); } .diff { font-weight: 400; font-size: 11px; color: var(--muted); }
.cov { padding: 1px 8px; border-radius: 10px; font-size: 12px; font-weight: 600; } .cov.Supported { background: #e3f3e9; color: var(--ok); } .cov.Partial { background: #fff2d9; color: #8a5a00; } .cov.Not-covered { background: #eef1f4; color: var(--muted); }
.note { background: #f3f6fa; border-left: 4px solid var(--accent); padding: 10px 14px; color: var(--muted); }
@media print { body { background: #fff; } main { padding: 0; } }
</style></head><body><main>
<header><div class="sub">MINERVA · Satellite communications cyber-resilience evidence pack</div>
<h1>${escapeHtml(scenario.name)}</h1>
<div class="sub">Generated ${escapeHtml(report.generatedAtIso)} · scenario epoch ${escapeHtml(report.epochIso)} · ${report.durationS} s · seed ${report.seed} · ${escapeHtml(report.runtime)}</div></header>
<div class="note">Supporting evidence from a comparative engineering simulation with fictional equipment parameters. It is not a certification of compliance with Directive (EU) 2022/2555 (NIS2) or any other regulation, and results are not calibrated against physical equipment.</div>

<h2>Executive summary</h2>
<div class="kpis">
<div class="kpi">Configurations assessed<b>${report.variants.length}</b></div>
<div class="kpi">Reference services failing<b>${failing.length} / ${reference?.services.length ?? 0}</b></div>
<div class="kpi">Configurations meeting all contracts<b>${best.length}</b></div>
<div class="kpi">Official datasets used<b>${imported.length}</b></div>
</div>
<p>${failing.length > 0 ? `In the reference architecture, <strong>${failing.map((service) => escapeHtml(service.serviceName)).join(', ')}</strong> do not meet their contracts.` : 'The reference architecture meets every service contract.'}
${best.length > 0 ? ` All contracts are met by: <strong>${best.map((variant) => escapeHtml(variant.variant.name)).join(', ')}</strong> (${escapeHtml(best[0]?.variant.resourceDifferences.join(', ') ?? '')}).` : ' No assessed configuration meets every contract.'}</p>

<h2>Resilience matrix</h2>
${matrix(report)}
<p class="sub">Each cell: service verdict for that configuration and messages delivered. Same traffic, incidents, environment and seed in every row.</p>

<h2>Downstream critical functions (reference)</h2>
<table><thead><tr><th>Function</th><th>Sector</th><th>Downtime</th><th>Outages</th><th>Exposure</th></tr></thead><tbody>${impact || '<tr><td colspan="5">No critical functions defined.</td></tr>'}</tbody></table>

<h2>Mapping to NIS2 Article 21(2) risk-management measures</h2>
<table><thead><tr><th>Art.</th><th>Measure</th><th>Coverage</th><th>Evidence from this assessment</th></tr></thead><tbody>${measures}</tbody></table>
<p class="sub">Directive (EU) 2022/2555, Art. 21(2) (summarised): https://eur-lex.europa.eu/eli/dir/2022/2555/oj</p>

<h2>Observations</h2>
<ul>${report.observations.map((observation) => `<li>${escapeHtml(observation)}</li>`).join('')}${report.sharedDependencyFindings.map((finding) => `<li>Common-cause risk: ${escapeHtml(finding.alternatives.join(' / '))} share ${escapeHtml(finding.sharedLeafIds.join(', '))}.</li>`).join('')}</ul>

<h2>Data provenance</h2>
<ul>${sources}</ul>
${ablation ? `<p>Ablation on the reference:</p><ul>${ablation}</ul>` : ''}
</main></body></html>
`;
}

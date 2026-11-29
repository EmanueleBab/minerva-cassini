// Engineering assessment export (Markdown). Contains only computed results,
// declared assumptions and dataset provenance; recommendations are restricted
// to statements that follow directly from requirement outcomes.

import type { DatasetDescriptor } from '../data/datasets.ts';
import type { AssessmentReport, DataSourceContribution } from './runner.ts';

const MODEL_ASSUMPTIONS = [
  'Communication constellations (60-satellite LEO Walker 55°/1200 km, 6-satellite equatorial MEO) and all equipment parameters are fictional; IRIS²-inspired, not IRIS² data.',
  'Two-body + J2 secular propagation for synthetic orbits; GMST-only ECI→ECEF rotation.',
  'Link budget: C/N0 = EIRP − FSPL − A_rain − 1.5 dB + G/T + 228.6; both directions evaluated at the band representative frequency (Ka 20 GHz, Ku 12 GHz).',
  'DVB-S2 MODCODs: all 28 normal-frame rows of EN 302 307-1 V1.4.1 Table 13 + 1 dB implementation margin; quasi-error-free above threshold, PER not modelled.',
  'Threat library incidents (flood, ransomware, management-plane compromise, jamming, spoofing) are synthetic, in-process models of documented attack patterns; spoofing drags time at a stated rate; OSNMA verifies a real TESLA key chain (SHA-256, HMAC-SHA-256, Ed25519-signed root) with one tag per 30 s subframe, so detection is one subframe late; an available independent time reference cross-checks GNSS time at 3 sigma.',
  'Downstream critical-infrastructure consumers are fictional; a consumer is down when its required services are unavailable (route + eligibility); € exposure appears only where the user supplies a cost per hour.',
  'Rain: ITU-R P.838-3 regression k, α (eqs. 2–5, circular polarisation) × P.618 slant path (hR − hs)/sin θ; no reduction factors, no exceedance statistics, no sky-noise increase.',
  'Link state is piecewise constant between 1 s geometry evaluations; handover/acquisition duration 150 ms (synthetic).',
  'Satellites are modelled as regenerative switches; terminals and servers never relay.',
  'Timing holdover: u(t) = u0 + |y0|·t + ½|D|·t² with fictional oscillator parameters; no stochastic noise terms.',
  'Session keys are derived locally (X25519, ML-KEM-768 or both + HKDF); the key-establishment message is sent once per session through the simulated network at its real size (loads links, measured delivery time), but data traffic does not wait for it.',
  'Modelled cryptographic processing delays are fixed scenario parameters; measured execution times are reported separately and do not influence outcomes.',
];

function table(headers: string[], rows: string[][]): string {
  const escape = (cell: string) => cell.replace(/\|/g, '\\|').replace(/\n/g, ' ');
  return [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${row.map(escape).join(' | ')} |`)].join('\n');
}

export function renderAssessmentMarkdown(report: AssessmentReport, datasets: DatasetDescriptor[], contributions: DataSourceContribution[] | null): string {
  const completed = report.variants.filter((variant) => variant.status === 'completed');
  const lines: string[] = [];
  lines.push(`# MINERVA engineering assessment — ${report.scenarioName}`);
  lines.push('');
  lines.push(
    `Generated ${report.generatedAtIso} · scenario epoch ${report.epochIso} · duration ${report.durationS} s · seed ${report.seed} · runtime ${report.runtime}`,
  );
  lines.push('');
  lines.push(
    '> Comparative engineering simulation with fictional equipment parameters. Results are not calibrated against physical equipment and must not be read as certified RF or availability predictions.',
  );
  lines.push('');
  lines.push('## Configuration summary');
  lines.push('');
  lines.push(
    table(
      ['Configuration', 'Resource differences', 'Overall', ...(completed[0]?.services.map((service) => service.serviceName) ?? [])],
      report.variants.map((variant) => [
        variant.variant.name,
        variant.variant.resourceDifferences.join(', ') || '—',
        variant.verdict ?? `not run (${variant.unavailableReason ?? ''})`,
        ...variant.services.map((service) => service.verdict),
      ]),
    ),
  );
  lines.push('');
  lines.push('Overall = worst requirement outcome (Failed > Unknown > Inconclusive > Passed). No aggregate score is computed.');
  lines.push('');
  lines.push('## Observations derived from results');
  lines.push('');
  for (const observation of report.observations) lines.push(`- ${observation}`);
  for (const finding of report.sharedDependencyFindings) {
    lines.push(`- Common-cause risk: alternatives ${finding.alternatives.join(' / ')} of ${finding.compositeId} share ${finding.sharedLeafIds.join(', ')}.`);
  }
  lines.push('');
  for (const variant of completed) {
    lines.push(`## ${variant.variant.name}`);
    lines.push('');
    lines.push(variant.variant.description);
    lines.push('');
    for (const service of variant.services) {
      lines.push(`### ${service.serviceName} — ${service.verdict}`);
      lines.push('');
      lines.push(
        table(
          ['Requirement', 'Result', 'Observed', 'Explanation'],
          service.requirements.map((result) => [result.label, result.status, result.observed, result.explanation]),
        ),
      );
      lines.push('');
      const m = service.metrics;
      lines.push(
        `Offered ${m.offered}, accepted ${m.accepted} (${m.acceptedOnTime} on time), blocked ${m.blocked}, dropped ${m.dropped}, genuine rejected ${m.rejectedGenuine}; mean delay ${m.meanDelayMs?.toFixed(2) ?? 'n/a'} ms, p95 ${m.p95DelayMs?.toFixed(2) ?? 'n/a'} ms; availability ${m.communicationAvailability === null ? 'n/a' : (m.communicationAvailability * 100).toFixed(2) + ' %'}; interruptions ${m.interruptionCount} (total ${m.totalInterruptionS.toFixed(0)} s); crypto overhead ${m.meanCryptographicOverheadBytes?.toFixed(0) ?? 'n/a'} B/message; fixtures rejected ${m.fixturesRejected}/${m.fixturesInjected}.`,
      );
      lines.push('');
    }
    for (const timing of variant.timing) {
      lines.push(
        `Timing ${timing.receiverId}: max uncertainty ${timing.maxUncertaintyNs?.toFixed(0) ?? 'n/a'} ns, holdover ${timing.holdoverSeconds.toFixed(0)} s.`,
      );
    }
    lines.push(`Handovers: ${variant.handoverCount}.`);
    if (variant.consumers.length > 0) {
      lines.push('');
      lines.push(
        table(
          ['Downstream function', 'Sector', 'Depends on', 'Downtime', 'Outages (longest)', 'Exposure'],
          variant.consumers.map((consumer) => [
            consumer.name,
            consumer.sector,
            consumer.dependsOnServiceIds.join(consumer.requiresAll ? ' AND ' : ' OR '),
            `${consumer.downtimeS.toFixed(0)} s of ${consumer.observedS.toFixed(0)} s`,
            `${consumer.outages} (${consumer.longestOutageS.toFixed(0)} s)`,
            consumer.exposureEur === null ? 'no cost supplied' : `€${consumer.exposureEur.toFixed(0)}`,
          ]),
        ),
      );
    }
    lines.push('');
  }
  if (contributions) {
    lines.push('## European data source contributions (ablation on Reference)');
    lines.push('');
    lines.push(
      table(
        ['Source', 'Status', 'Effect of removal'],
        contributions.map((entry) => [entry.description, entry.status, entry.changes.join('; ')]),
      ),
    );
    lines.push('');
  }
  lines.push('## Dataset provenance');
  lines.push('');
  lines.push(
    table(
      ['Dataset', 'Status', 'Retrieved', 'Records', 'Consumed by', 'Limitations'],
      datasets.map((dataset) => [
        dataset.sourceName,
        `${dataset.status}: ${dataset.statusDetail}`,
        dataset.retrievalDate ?? '—',
        String(dataset.importedRecords),
        dataset.consumingModel,
        dataset.limitations.join('; '),
      ]),
    ),
  );
  lines.push('');
  lines.push('## Model assumptions');
  lines.push('');
  for (const assumption of MODEL_ASSUMPTIONS) lines.push(`- ${assumption}`);
  lines.push('');
  return lines.join('\n');
}

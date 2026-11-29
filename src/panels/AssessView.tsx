// Assess mode: runs the resilience test suite (every configuration through the same engine, traffic,
// incidents and seed), then shows the design ranking, the configuration × service matrix, robustness
// runs, derived observations, requirement details and the per-dataset ablation.

import { useEffect, useState } from 'react';
import { api, type AssessmentResponse } from '../api.ts';
import { errorMessage, fixed, percent } from '../format.ts';
import { ResilienceMatrix } from './ResilienceMatrix.tsx';
import { ConfigRanking } from './charts.tsx';
import { RobustnessPanel } from './RobustnessPanel.tsx';

export function AssessView({ assessmentStatus, onError }: { assessmentStatus: string; onError: (message: string) => void }) {
  const [assessment, setAssessment] = useState<AssessmentResponse | null>(null);
  const [selectedVariant, setSelectedVariant] = useState<string>('reference');
  useEffect(() => {
    api.assessment().then(setAssessment, (error: unknown) => onError(errorMessage(error)));
  }, [assessmentStatus, onError]);

  const result = assessment?.result;
  const variants = result?.report.variants ?? [];
  const detail = variants.find((variant) => variant.variant.id === selectedVariant);

  return (
    <div className="panel-body" style={{ background: 'var(--surface-0)' }}>
      <div className="form-row">
        <button
          className="btn primary"
          disabled={assessmentStatus === 'running'}
          onClick={() => api.runAssessment().catch((error: unknown) => onError(errorMessage(error)))}
        >
          {assessmentStatus === 'running' ? 'Assessment running…' : 'Run resilience test suite'}
        </button>
        <a className="btn" href="/api/assessment/report.md" aria-disabled={!result}>
          Export engineering report (.md)
        </a>
        <a className="btn" href="/api/assessment/evidence.html" target="_blank" rel="noreferrer" aria-disabled={!result}>
          Open NIS2 evidence pack ↗
        </a>
        <span className="muted">Runs every configuration against the same traffic, incidents, environment and seed using the interactive engine.</span>
      </div>
      {assessment?.status === 'failed' && <div className="callout">Assessment failed: {assessment.error}</div>}
      {!result && assessment?.status !== 'running' && <p className="muted">No assessment results yet.</p>}
      {assessmentStatus === 'running' ? (
        <div className="assess-running" role="status">
          <span className="spinner" aria-hidden="true" /> Running every configuration through the engine (same traffic, incidents and seed)…
        </div>
      ) : null}
      {result && (
        <>
          <h3 className="section">
            Configuration comparison (generated {result.report.generatedAtIso}, {result.report.runtime})
          </h3>
          <ConfigRanking variants={variants} onSelect={setSelectedVariant} />
          <h3 className="section">Detail per service</h3>
          <ResilienceMatrix variants={variants} selectedId={selectedVariant} onSelect={setSelectedVariant} />
          <RobustnessPanel refreshKey={assessmentStatus} onError={onError} />
          <p className="faint">Overall = worst requirement outcome. No aggregate security score is computed.</p>
          <h3 className="section">Observations derived from results</h3>
          <ul>
            {result.report.observations.map((observation) => (
              <li key={observation}>{observation}</li>
            ))}
          </ul>
          {result.report.sharedDependencyFindings.map((finding) => (
            <div key={finding.compositeId} className="callout">
              Common-cause risk: {finding.alternatives.join(' / ')} share {finding.sharedLeafIds.join(', ')}
            </div>
          ))}
          {detail && detail.status === 'completed' && (
            <>
              <h3 className="section">{detail.variant.name} — requirement results</h3>
              <p className="muted">{detail.variant.description}</p>
              {detail.services.map((service) => (
                <div key={service.serviceId} style={{ marginBottom: 12 }}>
                  <div className="form-row">
                    <strong>{service.serviceName}</strong>
                    <span className={`badge ${service.verdict}`}>{service.verdict}</span>
                    <span className="faint mono">
                      offered {String(service.metrics['offered'])} · accepted {String(service.metrics['accepted'])} · availability{' '}
                      {percent(service.metrics['communicationAvailability'] as number | null)} · overhead{' '}
                      {fixed(service.metrics['meanCryptographicOverheadBytes'] as number | null, 0, 'B')}
                    </span>
                  </div>
                  <table className="grid">
                    <thead>
                      <tr>
                        <th>Requirement</th>
                        <th>Result</th>
                        <th>Observed</th>
                        <th>Explanation</th>
                      </tr>
                    </thead>
                    <tbody>
                      {service.requirements.map((requirement) => (
                        <tr key={requirement.label}>
                          <td>{requirement.label}</td>
                          <td>
                            <span className={`badge ${requirement.status}`}>{requirement.status}</span>
                          </td>
                          <td className="mono">{requirement.observed}</td>
                          <td>{requirement.explanation}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </>
          )}
          <h3 className="section">European data source contributions (ablation on Reference)</h3>
          <table className="grid">
            <thead>
              <tr>
                <th>Source</th>
                <th>Status</th>
                <th>Effect of removal</th>
              </tr>
            </thead>
            <tbody>
              {result.contributions.map((entry) => (
                <tr key={entry.sourceId}>
                  <td>{entry.description}</td>
                  <td>
                    <span className={`badge ${entry.status === 'evaluated' ? 'Calculated' : 'Missing'}`}>{entry.status}</span>
                  </td>
                  <td>{entry.changes.join('; ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

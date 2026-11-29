// Robustness check view: pass / fail / unknown share of each service contract over
// several runs with different seeds and jittered incident times.

import { useEffect, useState } from 'react';
import { errorMessage } from '../format.ts';

interface RobustnessResult {
  variantId: string;
  variantName: string;
  runs: number;
  jitterS: number;
  services: Array<{ serviceId: string; serviceName: string; passed: number; failed: number; unknown: number }>;
  allContractsMetRuns: number;
}

interface RobustnessState {
  status: 'idle' | 'running' | 'completed' | 'failed';
  error: string | null;
  results: RobustnessResult[] | null;
}

export function RobustnessPanel({ refreshKey, onError }: { refreshKey: string; onError: (message: string) => void }) {
  const [state, setState] = useState<RobustnessState | null>(null);
  const [poll, setPoll] = useState(0);
  useEffect(() => {
    let cancelled = false;
    fetch('/api/robustness')
      .then((response) => response.json() as Promise<RobustnessState>)
      .then((body) => !cancelled && setState(body))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [refreshKey, poll]);
  useEffect(() => {
    if (state?.status !== 'running') return;
    const timer = setTimeout(() => setPoll((value) => value + 1), 2000);
    return () => clearTimeout(timer);
  }, [state, poll]);

  const start = () =>
    fetch('/api/robustness/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      .then(async (response) => {
        if (!response.ok) throw new Error(((await response.json()) as { error?: string }).error ?? `HTTP ${response.status}`);
        setPoll((value) => value + 1);
      })
      .catch((error: unknown) => onError(errorMessage(error)));

  return (
    <section className="robustness" aria-label="Robustness check">
      <h3 className="section">Robustness — do the verdicts survive small changes?</h3>
      <div className="form-row">
        <button className="btn" disabled={state?.status === 'running'} onClick={() => void start()}>
          {state?.status === 'running' ? 'Running 12 perturbed runs…' : 'Run robustness check (Reference vs Combined, 6 runs each)'}
        </button>
        <span className="faint">Each run uses another seed and shifts every incident by up to ±30 s.</span>
        {state?.status === 'running' ? <span className="spinner" aria-hidden="true" /> : null}
      </div>
      {state?.status === 'failed' ? <div className="callout bad">{state.error}</div> : null}
      {state?.results ? (
        <div className="robustness-grid">
          {state.results.map((result) => (
            <div key={result.variantId} className="robustness-card">
              <div className="robustness-head">
                <strong>{result.variantName}</strong>
                <span className={`badge ${result.allContractsMetRuns === result.runs ? 'Passed' : result.allContractsMetRuns === 0 ? 'Failed' : 'warn'}`}>
                  all contracts met in {result.allContractsMetRuns}/{result.runs} runs
                </span>
              </div>
              {result.services.map((service) => (
                <div
                  key={service.serviceId}
                  className="robustness-row"
                  title={`${service.passed} passed · ${service.failed} failed · ${service.unknown} unknown`}
                >
                  <span className="robustness-name">{service.serviceName}</span>
                  <span className="robustness-bar" role="img" aria-label={`${service.passed} of ${result.runs} runs passed`}>
                    <span className="seg Passed" style={{ width: `${(service.passed / result.runs) * 100}%` }} />
                    <span className="seg Failed" style={{ width: `${(service.failed / result.runs) * 100}%` }} />
                    <span className="seg Unknown" style={{ width: `${(service.unknown / result.runs) * 100}%` }} />
                  </span>
                  <span className="mono">
                    {service.passed}/{result.runs}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

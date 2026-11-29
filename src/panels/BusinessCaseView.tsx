// Business case: who needs MINERVA and why (cited evidence), what the simulation itself shows the
// defences are worth (downtime avoided per critical function, priced only with user-supplied costs),
// how it compares with existing tools (cited sources), and the business model / validation plan.

import { useEffect, useState } from 'react';
import { api, type AssessmentResponse, type VariantResultView } from '../api.ts';
import { BUSINESS_MODEL, CAPABILITIES, DRIVERS, MARKET, POSITIONING, USE_CASES, VALIDATION_PLAN, type Coverage } from '../content/market.ts';
import type { TourTarget } from './GuidedTour.tsx';
import { errorMessage } from '../format.ts';

const USE_CASE_TARGETS: Array<{ target: TourTarget; label: string }> = [
  { target: 'incidents', label: 'Try an outage' },
  { target: 'assess', label: 'Compare architectures' },
  { target: 'incidents', label: 'Jam Galileo' },
  { target: 'assess', label: 'See the PQ cost' },
];

const COVERAGE_LABEL: Record<Coverage, string> = { yes: 'Covered', partial: 'Partly', 'not-found': 'Not in cited sources' };

function readStored(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function store(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* per-viewer convenience only */
  }
}

const euro = (value: number) => `€${Math.round(value).toLocaleString('en-GB')}`;

function ValueOfResilience({
  reference,
  combined,
  onNavigate,
  onRun,
  running,
}: {
  reference: VariantResultView | undefined;
  combined: VariantResultView | undefined;
  onNavigate: (target: TourTarget) => void;
  onRun: () => void;
  running: boolean;
}) {
  const [costs, setCosts] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(readStored('minerva.business.costs') || '{}') as Record<string, string>;
    } catch {
      return {};
    }
  });
  const [events, setEvents] = useState(() => readStored('minerva.business.events'));
  const setCost = (id: string, value: string) => {
    const next = { ...costs, [id]: value };
    setCosts(next);
    store('minerva.business.costs', JSON.stringify(next));
  };

  if (!reference?.consumers || !combined?.consumers) {
    return (
      <div className="bc-empty">
        <p>
          Run the assessment once: the Reference network and the Combined defensive configuration then face identical traffic, weather and attacks, and this
          section shows how much critical-function downtime the defences avoid.
        </p>
        <button className="btn primary" disabled={running} onClick={onRun}>
          {running ? 'Assessment running…' : 'Run the assessment'}
        </button>{' '}
        <button className="btn" onClick={() => onNavigate('assess')}>
          Open Assess
        </button>
      </div>
    );
  }

  const rows = reference.consumers.map((consumer) => {
    const after = combined.consumers?.find((candidate) => candidate.consumerId === consumer.consumerId);
    const avoidedS = Math.max(0, consumer.downtimeS - (after?.downtimeS ?? consumer.downtimeS));
    const cost = Number(costs[consumer.consumerId]);
    return { consumer, afterS: after?.downtimeS ?? null, avoidedS, cost: costs[consumer.consumerId] && Number.isFinite(cost) && cost >= 0 ? cost : null };
  });
  const scale = Math.max(1, ...rows.map((row) => row.consumer.downtimeS));
  const eventsPerYear = Number(events);
  const priced = rows.filter((row) => row.cost !== null);
  const avoidedPerEvent = priced.reduce((sum, row) => sum + (row.avoidedS / 3600) * (row.cost ?? 0), 0);
  const observedS = reference.consumers[0]?.observedS ?? 0;

  return (
    <div className="bc-value">
      <div className="bc-bars" role="table" aria-label="Critical-function downtime, Reference vs Combined">
        <div className="bc-legend" aria-hidden="true">
          <span>
            <i className="bc-swatch before" /> Reference network
          </span>
          <span>
            <i className="bc-swatch after" /> Combined defences
          </span>
          <span className="faint">downtime during the {Math.round(observedS / 60)}-minute exercise (same attacks, same weather)</span>
        </div>
        {rows.map((row) => (
          <div key={row.consumer.consumerId} className="bc-bar-row" role="row">
            <div className="bc-bar-name" role="cell">
              <strong>{row.consumer.name}</strong>
              <span className="faint">{row.consumer.sector}</span>
            </div>
            <div className="bc-bar-track" role="cell">
              <span
                className="bc-bar before"
                style={{ width: `${(row.consumer.downtimeS / scale) * 100}%` }}
                title={`Reference: ${row.consumer.downtimeS} s down`}
              />
              <span className="bc-bar after" style={{ width: `${((row.afterS ?? 0) / scale) * 100}%` }} title={`Combined: ${row.afterS ?? '?'} s down`} />
            </div>
            <div className="bc-bar-values mono" role="cell">
              {row.consumer.downtimeS} s → {row.afterS ?? '?'} s
              <span className={row.avoidedS > 0 ? 'bc-avoided' : 'faint'}>{row.avoidedS > 0 ? ` −${row.avoidedS} s` : ' no change'}</span>
            </div>
            <label className="bc-cost" role="cell">
              <span className="faint">€ per hour down</span>
              <input
                type="number"
                min={0}
                inputMode="decimal"
                placeholder="your figure"
                value={costs[row.consumer.consumerId] ?? ''}
                onChange={(event) => setCost(row.consumer.consumerId, event.target.value)}
              />
            </label>
          </div>
        ))}
      </div>
      <div className="bc-total">
        <label>
          <span className="faint">Incidents like this per year</span>
          <input
            type="number"
            min={0}
            placeholder="your figure"
            value={events}
            onChange={(event) => (setEvents(event.target.value), store('minerva.business.events', event.target.value))}
          />
        </label>
        <div>
          <div className="kpi-label">Downtime cost avoided</div>
          <div className="kpi-value">{priced.length === 0 ? '—' : euro(avoidedPerEvent)}</div>
          <div className="kpi-detail">
            per incident pattern {priced.length === 0 ? '(enter a cost per hour)' : `(${priced.length} of ${rows.length} functions priced)`}
          </div>
        </div>
        <div>
          <div className="kpi-label">Per year</div>
          <div className="kpi-value">{priced.length === 0 || !(eventsPerYear > 0) ? '—' : euro(avoidedPerEvent * eventsPerYear)}</div>
          <div className="kpi-detail">your costs × simulated downtime × your frequency</div>
        </div>
      </div>
      <p className="faint">
        MINERVA does not invent costs or frequencies: downtime comes from the engine, every € figure from your inputs. For scale, the UK government estimates a
        24-hour GNSS outage at £1.42 bn.
      </p>
    </div>
  );
}

export function BusinessCaseView({
  assessmentStatus,
  onNavigate,
  onError,
}: {
  assessmentStatus: string;
  onNavigate: (target: TourTarget) => void;
  onError: (message: string) => void;
}) {
  const [assessment, setAssessment] = useState<AssessmentResponse | null>(null);
  useEffect(() => {
    let cancelled = false;
    api
      .assessment()
      .then((body) => !cancelled && setAssessment(body))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [assessmentStatus]);
  const variants = assessment?.result?.report.variants ?? [];
  const reference = variants.find((variant) => variant.variant.id === 'reference');
  const combined = variants.find((variant) => variant.variant.id === 'combined');

  return (
    <div className="overview business">
      <header className="overview-hero">
        <h1>Business case</h1>
        <p className="muted">
          Satellite networks now carry the control, timing and data of critical infrastructure — and they are attacked every day. Operators must prove their
          resilience to supervisors; nobody can afford to test it on the live network. MINERVA is where they test it.
        </p>
      </header>

      <section aria-label="Why customers must act">
        <h3 className="section">Why they must act — regulation and programmes</h3>
        <div className="evidence-row">
          {DRIVERS.map((item) => (
            <a key={item.title} className="evidence" href={item.sourceUrl} target="_blank" rel="noreferrer">
              <div className="evidence-figure">{item.figure}</div>
              <div className="evidence-title">{item.title}</div>
              <div className="faint">{item.detail}</div>
              <div className="faint bc-source">{item.sourceLabel} ↗</div>
            </a>
          ))}
        </div>
      </section>

      <section aria-label="Value of resilience">
        <h3 className="section">What the defences are worth — computed by the engine</h3>
        <ValueOfResilience
          reference={reference}
          combined={combined}
          onNavigate={onNavigate}
          running={assessmentStatus === 'running'}
          onRun={() => api.runAssessment().catch((error: unknown) => onError(errorMessage(error)))}
        />
      </section>

      <section aria-label="Customers">
        <h3 className="section">Who buys it — and the question it answers</h3>
        <div className="bc-usecases">
          {USE_CASES.map((useCase, index) => {
            const action = USE_CASE_TARGETS[index];
            return (
              <article key={useCase.who} className="bc-usecase">
                <div className="bc-who">{useCase.who}</div>
                <div className="bc-question">“{useCase.question}”</div>
                <div className="faint">{useCase.answer}</div>
                {action ? (
                  <button className="btn small" onClick={() => onNavigate(action.target)}>
                    {action.label} →
                  </button>
                ) : null}
              </article>
            );
          })}
        </div>
      </section>

      <section aria-label="Positioning">
        <h3 className="section">Where it sits — capabilities named in public sources</h3>
        <div className="bc-matrix-wrap">
          <table className="bc-matrix">
            <thead>
              <tr>
                <th />
                {POSITIONING.map((row) => (
                  <th key={row.tool} className={row.sourceUrl === null ? 'us' : ''}>
                    {row.sourceUrl ? (
                      <a href={row.sourceUrl} target="_blank" rel="noreferrer">
                        {row.tool}
                      </a>
                    ) : (
                      row.tool
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {CAPABILITIES.map((capability, index) => (
                <tr key={capability}>
                  <th scope="row">{capability}</th>
                  {POSITIONING.map((row) => {
                    const coverage = row.coverage[index] ?? 'not-found';
                    return (
                      <td key={row.tool} className={`${coverage}${row.sourceUrl === null ? ' us' : ''}`} title={`${row.tool}: ${COVERAGE_LABEL[coverage]}`}>
                        <span className="bc-dot" aria-hidden="true" />
                        <span className="sr-only">{COVERAGE_LABEL[coverage]}</span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="bc-matrix-legend faint">
            <span>
              <span className="bc-dot yes" /> covered
            </span>
            <span>
              <span className="bc-dot partial" /> partly
            </span>
            <span>
              <span className="bc-dot not-found" /> not found in the cited sources (not a claim that the product lacks it)
            </span>
            <span>Sources and detail: docs/COMMERCIAL.md. The incumbents are far deeper on RF physics and protocol fidelity.</span>
          </div>
        </div>
      </section>

      <div className="overview-grid">
        <section aria-label="Market size">
          <h3 className="section">Market (top-down ranges)</h3>
          <table className="grid">
            <thead>
              <tr>
                <th>Segment</th>
                <th>Size</th>
                <th>Growth</th>
              </tr>
            </thead>
            <tbody>
              {MARKET.map((row) => (
                <tr key={row.segment}>
                  <td>
                    <a href={row.sourceUrl} target="_blank" rel="noreferrer">
                      {row.segment}
                    </a>
                  </td>
                  <td className="mono">{row.size}</td>
                  <td className="mono">{row.growth}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section aria-label="Business model">
          <h3 className="section">Business model (hypotheses)</h3>
          <ol className="bc-model">
            {BUSINESS_MODEL.map((item) => (
              <li key={item.title}>
                <strong>{item.title}</strong> <span className="faint">{item.detail}</span>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <section aria-label="Validation plan">
        <h3 className="section">Validation plan — no customers yet, and we say so</h3>
        <ol className="bc-timeline">
          {VALIDATION_PLAN.map((step) => (
            <li key={step.step} className={step.status}>
              <span className="bc-step-status">{step.status}</span>
              <strong>{step.step}</strong>
              <span className="faint">{step.evidence}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

// "Situation now": the overview in plain sentences — overall state, what is causing
// it, who is affected and what to try next. Every sentence is built from the same
// /api/overview payload and engine snapshot the charts use; nothing is invented.

import type { ReactNode } from 'react';
import type { EngineSnapshot } from '../../shared/domain.ts';
import type { MissionOverview } from '../../shared/overview.ts';
import { incidentLabel, Term } from './charts.tsx';
import type { TourTarget } from './GuidedTour.tsx';

function duration(seconds: number): string {
  return seconds >= 120 ? `${(seconds / 60).toFixed(1)} min` : `${seconds.toFixed(0)} s`;
}

export function SituationSummary({
  overview,
  snapshot,
  onNavigate,
}: {
  overview: MissionOverview;
  snapshot: EngineSnapshot;
  onNavigate: (target: TourTarget) => void;
}) {
  const failing = overview.services.filter((service) => service.verdict === 'Failed');
  const downNow = overview.services.filter((service) => service.availability.at(-1)?.[1] === 0);
  const consumersDown = overview.consumers.filter((consumer) => consumer.currentlyDown);
  const hurt = [...overview.consumers].filter((consumer) => consumer.downtimeS > 0).sort((a, b) => b.downtimeS - a.downtimeS);
  const active = overview.incidents.filter((incident) => incident.active);
  const past = overview.incidents.filter((incident) => !incident.active && incident.type !== 'protectedMessageFixture');
  const timing = snapshot.timing[0];
  const threshold = overview.timing[0]?.thresholdNs ?? null;
  const started = overview.simTimeS > 0;

  const level: 'ok' | 'warn' | 'bad' | 'idle' = !started
    ? 'idle'
    : timing?.spoofingUndetected || consumersDown.length > 0 || downNow.length > 0
      ? 'bad'
      : failing.length > 0 || active.length > 0 || timing?.mode === 'holdover'
        ? 'warn'
        : 'ok';
  const headline = {
    idle: 'Ready. Press ▶ Run, then launch an attack from the threat library to see what breaks.',
    ok: 'All services are running normally.',
    warn:
      failing.length > 0
        ? `Degraded: ${failing.length} of ${overview.services.length} service contracts already broken.`
        : 'Under attack, but services are holding.',
    bad: `Critical: ${consumersDown.length > 0 ? `${consumersDown.length} critical function${consumersDown.length === 1 ? ' is' : 's are'} down right now` : `${downNow.length} service${downNow.length === 1 ? ' is' : 's are'} down right now`}.`,
  }[level];

  const lines: ReactNode[] = [];
  for (const incident of active)
    lines.push(
      <>
        <strong>{incidentLabel(incident.type)}</strong> ({incident.name}) active since T+{incident.startS.toFixed(0)} s.
      </>,
    );
  if (past.length > 0)
    lines.push(
      <>
        {past.length} earlier incident{past.length === 1 ? '' : 's'} ended — see the timeline below.
      </>,
    );
  if (timing) {
    if (timing.spoofingUndetected)
      lines.push(
        <>
          <strong>Clock is being spoofed and nobody noticed:</strong> it reports {timing.estimatedUncertaintyNs?.toFixed(0) ?? '?'} ns but is really{' '}
          {timing.trueTimeErrorNs?.toFixed(0) ?? '?'} ns wrong. Enable <Term k="osnma">OSNMA</Term> or an independent clock in Design.
        </>,
      );
    else if (timing.mode === 'holdover')
      lines.push(
        <>
          Galileo signal lost — the clock is in <Term k="holdover">holdover</Term> and drifting: {timing.estimatedUncertaintyNs?.toFixed(0) ?? '?'} ns
          {threshold !== null ? ` of the ${threshold} ns allowed` : ''}.
        </>,
      );
    else if (timing.mode === 'unavailable') lines.push(<>No usable time source: services that need precise time cannot run.</>);
    else if (started)
      lines.push(
        <>
          Galileo time is <Term k="locked">locked</Term> ({timing.estimatedUncertaintyNs?.toFixed(0) ?? '?'} ns
          {threshold !== null ? `, limit ${threshold} ns` : ''}).
        </>,
      );
  }
  for (const service of failing.slice(0, 3))
    lines.push(
      <>
        <strong>{service.serviceName}</strong> broke its <Term k="contract">contract</Term>: {service.failedRequirements[0] ?? 'requirement failed'}
        {service.failedRequirements.length > 1 ? ` (+${service.failedRequirements.length - 1} more)` : ''}.
      </>,
    );
  if (hurt[0])
    lines.push(
      <>
        Hardest hit: <strong>{hurt[0].name}</strong> — {duration(hurt[0].downtimeS)} without service
        {hurt[0].exposureEur !== null ? `, about €${Math.round(hurt[0].exposureEur).toLocaleString('en')} at risk` : ''}.
      </>,
    );

  return (
    <section className={`situation ${level}`} aria-label="Situation summary">
      <div className="situation-head">
        <span className="situation-icon" aria-hidden="true">
          {{ idle: '▶', ok: '✓', warn: '!', bad: '✕' }[level]}
        </span>
        <div>
          <div className="situation-kicker">Situation at T+{overview.simTimeS.toFixed(0)} s</div>
          <div className="situation-headline">{headline}</div>
        </div>
      </div>
      {lines.length > 0 ? (
        <ul className="situation-lines">
          {lines.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      ) : null}
      <div className="situation-actions">
        {level === 'idle' || active.length === 0 ? (
          <button className="btn" onClick={() => onNavigate('incidents')}>
            Launch an attack →
          </button>
        ) : null}
        {started ? (
          <button className="btn" onClick={() => onNavigate('assess')}>
            Which design would survive this? →
          </button>
        ) : null}
        <button className="btn" onClick={() => onNavigate('map')}>
          See it on the map →
        </button>
      </div>
    </section>
  );
}

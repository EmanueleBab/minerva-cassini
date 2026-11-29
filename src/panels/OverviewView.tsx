// Mission overview: live service-contract verdicts, timing and availability over
// simulation time, message/fixture outcomes — all read from GET /api/overview,
// i.e. from the authoritative engine at its current time. The cited "why" strip is
// static context from docs/MARKET.md.

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { EngineSnapshot, Scenario } from '../../shared/domain.ts';
import type { MissionOverview, OverviewService, OverviewTiming, RequirementStatus } from '../../shared/overview.ts';
import { api, type DatasetsResponse } from '../api.ts';
import { EVIDENCE } from '../content/market.ts';
import { GuidedTour, type TourTarget } from './GuidedTour.tsx';
import { SiteImagery } from './SiteImagery.tsx';
import { DelayChart, Term, TrafficChart } from './charts.tsx';
import { SituationSummary } from './SituationSummary.tsx';
import { errorMessage } from '../format.ts';

const SECTOR_ICON: Record<string, string> = { energy: '⚡', telecom: '📡', transport: '✈', finance: '€', emergency: '🚑', government: '🏛', other: '◆' };

const STATUS_ICON: Record<RequirementStatus, string> = { Passed: '✓', Failed: '✕', Unknown: '?', Inconclusive: '…' };

function Tile({
  label,
  value,
  detail,
  tone,
}: {
  label: ReactNode;
  value: string;
  detail?: string | undefined;
  tone?: 'ok' | 'bad' | 'warn' | 'unknown' | undefined;
}) {
  return (
    <div className={`kpi ${tone ?? ''}`}>
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
      {detail ? <div className="kpi-detail">{detail}</div> : null}
    </div>
  );
}

const CHART_H = 220;
const PAD = { left: 52, right: 12, top: 12, bottom: 26 };

export function TimingChart({ timing, durationS, nowS }: { timing: OverviewTiming; durationS: number; nowS: number }) {
  const [hover, setHover] = useState<number | null>(null);
  // The coordinate system follows the rendered width so text stays at its CSS size.
  const frame = useRef<HTMLDivElement | null>(null);
  const [CHART_W, setChartWidth] = useState(520);
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => entry && setChartWidth(Math.max(320, Math.round(entry.contentRect.width))));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const values = timing.samples.flatMap((sample) => [sample[1], sample[3]]).filter((value): value is number => value !== null);
  const hasHiddenError = timing.samples.some(([, estimate, , truth]) => truth !== null && estimate !== null && truth > estimate + 1e-6);
  const maxValue = Math.max(timing.thresholdNs ?? 0, ...values, 100) * 1.15;
  const x = (timeS: number) => PAD.left + (timeS / durationS) * (CHART_W - PAD.left - PAD.right);
  const y = (ns: number) => CHART_H - PAD.bottom - (ns / maxValue) * (CHART_H - PAD.top - PAD.bottom);
  const path = timing.samples
    .map(([timeS, ns], index) =>
      ns === null ? null : `${index === 0 || timing.samples[index - 1]?.[1] === null ? 'M' : 'L'}${x(timeS).toFixed(1)},${y(ns).toFixed(1)}`,
    )
    .filter((segment): segment is string => segment !== null)
    .join('');
  const truthPath = timing.samples
    .map(([timeS, , , truth], index) =>
      truth === null ? null : `${index === 0 || timing.samples[index - 1]?.[3] === null ? 'M' : 'L'}${x(timeS).toFixed(1)},${y(truth).toFixed(1)}`,
    )
    .filter((segment): segment is string => segment !== null)
    .join('');
  const holdoverBands: Array<[number, number]> = [];
  let start: number | null = null;
  for (const [timeS, , mode] of timing.samples) {
    if (mode === 'holdover' && start === null) start = timeS;
    if (mode !== 'holdover' && start !== null) {
      holdoverBands.push([start, timeS]);
      start = null;
    }
  }
  if (start !== null) holdoverBands.push([start, timing.samples.at(-1)?.[0] ?? start]);
  const ticks = [0, maxValue / 2, maxValue].map((value) => Math.round(value / 50) * 50);
  const hovered =
    hover === null
      ? null
      : timing.samples.reduce<(typeof timing.samples)[number] | null>(
          (best, sample) => (best === null || Math.abs(sample[0] - hover) < Math.abs(best[0] - hover) ? sample : best),
          null,
        );

  return (
    <figure className="chart" ref={frame}>
      <figcaption>
        <strong>{timing.receiverId} timing uncertainty</strong>
        <span className="faint">
          {' '}
          · ns · solid = receiver's own estimate · shaded = holdover{hasHiddenError ? ' · dashed red = true error (undetected spoofing)' : ''}
        </span>
      </figcaption>
      <svg
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        role="img"
        aria-label={`Timing uncertainty of ${timing.receiverId} over simulation time`}
        onMouseMove={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect();
          const px = ((event.clientX - bounds.left) / bounds.width) * CHART_W;
          setHover(Math.max(0, Math.min(nowS, ((px - PAD.left) / (CHART_W - PAD.left - PAD.right)) * durationS)));
        }}
        onMouseLeave={() => setHover(null)}
      >
        {holdoverBands.map(([from, to]) => (
          <rect key={from} x={x(from)} y={PAD.top} width={Math.max(1, x(to) - x(from))} height={CHART_H - PAD.top - PAD.bottom} className="band-holdover" />
        ))}
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={PAD.left} x2={CHART_W - PAD.right} y1={y(tick)} y2={y(tick)} className="grid" />
            <text x={PAD.left - 6} y={y(tick) + 4} textAnchor="end" className="axis">
              {tick}
            </text>
          </g>
        ))}
        {timing.thresholdNs !== null ? (
          <g>
            <line x1={PAD.left} x2={CHART_W - PAD.right} y1={y(timing.thresholdNs)} y2={y(timing.thresholdNs)} className="threshold" />
            <text x={CHART_W - PAD.right} y={y(timing.thresholdNs) - 5} textAnchor="end" className="axis">
              requirement ≤ {timing.thresholdNs} ns
            </text>
          </g>
        ) : null}
        {hasHiddenError ? <path d={truthPath} className="series-truth" /> : null}
        <path d={path} className="series" />
        <text x={PAD.left} y={CHART_H - 6} className="axis">
          T+0 s
        </text>
        <text x={CHART_W - PAD.right} y={CHART_H - 6} textAnchor="end" className="axis">
          T+{durationS} s
        </text>
        {hovered ? (
          <g>
            <line x1={x(hovered[0])} x2={x(hovered[0])} y1={PAD.top} y2={CHART_H - PAD.bottom} className="crosshair" />
            {hovered[1] !== null ? <circle cx={x(hovered[0])} cy={y(hovered[1])} r={4} className="point" /> : null}
          </g>
        ) : null}
      </svg>
      <div className="chart-readout" aria-live="polite">
        {hovered
          ? `T+${hovered[0].toFixed(0)} s · estimate ${hovered[1] === null ? 'none' : `${hovered[1].toFixed(0)} ns`}${hovered[3] !== null && hovered[1] !== null && hovered[3] > hovered[1] + 1e-6 ? ` · TRUE ERROR ${hovered[3].toFixed(0)} ns` : ''} · ${hovered[2]}`
          : 'Hover for values'}
      </div>
    </figure>
  );
}

function AvailabilityStrips({ services, durationS }: { services: OverviewService[]; durationS: number }) {
  const [hover, setHover] = useState<string | null>(null);
  return (
    <figure className="chart">
      <figcaption>
        <strong>Service availability over time</strong>
        <span className="faint"> · route exists and service eligible, 1 s engine samples</span>
      </figcaption>
      <svg width="0" height="0" aria-hidden="true" style={{ position: 'absolute' }}>
        <defs>
          <pattern id="hatch-down" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="var(--bad)" />
            <line x1="0" y1="0" x2="0" y2="6" stroke="rgba(0,0,0,.45)" strokeWidth="2" />
          </pattern>
        </defs>
      </svg>
      {services.map((service) => (
        <div key={service.serviceId} className="strip-row">
          <div className="strip-label">
            <span className={`badge ${service.verdict}`}>
              {STATUS_ICON[service.verdict]} {service.verdict}
            </span>{' '}
            {service.serviceName}
          </div>
          <svg
            viewBox="0 0 600 14"
            preserveAspectRatio="none"
            shapeRendering="crispEdges"
            className="strip"
            role="img"
            aria-label={`${service.serviceName} availability`}
          >
            {service.availability.map(([timeS, state], index) => {
              const next = service.availability[index + 1]?.[0] ?? timeS + 1;
              const fill = state === 1 ? 'var(--ok)' : state === 0 ? 'url(#hatch-down)' : 'var(--unknown)';
              return (
                <rect
                  key={timeS}
                  x={(timeS / durationS) * 600}
                  width={Math.max(0.6, ((next - timeS) / durationS) * 600) + 0.6}
                  y={0}
                  height={14}
                  fill={fill}
                  onMouseEnter={() =>
                    setHover(
                      `${service.serviceName} · T+${timeS.toFixed(0)} s · ${state === 1 ? 'available' : state === 0 ? 'unavailable' : 'eligibility unknown'}`,
                    )
                  }
                />
              );
            })}
          </svg>
          <div className="strip-figures mono">
            {service.communicationAvailability === null ? '—' : `${(service.communicationAvailability * 100).toFixed(1)} %`}
          </div>
        </div>
      ))}
      <div className="legend-row">
        <span>
          <i className="swatch-box" style={{ background: 'var(--ok)' }} /> available
        </span>
        <span>
          <i className="swatch-box hatched" /> unavailable
        </span>
        <span>
          <i className="swatch-box" style={{ background: 'var(--unknown)' }} /> eligibility unknown
        </span>
        <span className="faint">{hover ?? 'Hover a strip for details'}</span>
      </div>
    </figure>
  );
}

export function OverviewView({
  snapshot,
  datasets,
  scenario,
  onNavigate,
  onError,
}: {
  snapshot: EngineSnapshot;
  datasets: DatasetsResponse | null;
  scenario: Scenario;
  onNavigate: (target: TourTarget) => void;
  onError: (message: string) => void;
}) {
  const [overview, setOverview] = useState<MissionOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refreshKey = Math.floor(snapshot.simTimeMs / 2000);
  const finished = snapshot.pendingEvents === 0;
  useEffect(() => {
    let cancelled = false;
    api.overview().then(
      (result) => {
        if (!cancelled) {
          setOverview(result);
          setError(null);
        }
      },
      (caught: unknown) => !cancelled && setError(errorMessage(caught)),
    );
    return () => {
      cancelled = true;
    };
  }, [refreshKey, finished]);

  const verdictCounts = useMemo(() => {
    const counts: Record<RequirementStatus, number> = { Passed: 0, Failed: 0, Unknown: 0, Inconclusive: 0 };
    for (const service of overview?.services ?? []) counts[service.verdict]++;
    return counts;
  }, [overview]);
  const timing = snapshot.timing[0];
  const imported = datasets?.descriptors.filter((descriptor) => descriptor.status === 'Imported').length ?? 0;

  return (
    <div className="overview">
      <header className="overview-hero">
        <div>
          <h1>Mission overview</h1>
          <p className="muted">
            Live verdicts of every service contract at T+{(snapshot.simTimeMs / 1000).toFixed(0)} s of {(snapshot.durationMs / 1000).toFixed(0)} s, computed by
            the simulation engine from official European data. Press <strong>▶ Run</strong> to watch them evolve.
          </p>
        </div>
      </header>
      {error ? <div className="callout bad">{error}</div> : null}
      {overview ? <SituationSummary overview={overview} snapshot={snapshot} onNavigate={onNavigate} /> : null}
      <GuidedTour onNavigate={onNavigate} onError={onError} />

      <section className="kpi-row" aria-label="Key figures">
        <Tile
          label={<Term k="contract">Service contracts met</Term>}
          value={overview ? `${verdictCounts.Passed} / ${overview.services.length}` : '…'}
          detail={overview ? `${verdictCounts.Failed} failed · ${verdictCounts.Unknown} unknown` : undefined}
          tone={verdictCounts.Failed > 0 ? 'bad' : verdictCounts.Unknown > 0 ? 'unknown' : 'ok'}
        />
        <Tile
          label="Messages accepted"
          value={overview ? String(overview.messages.accepted) : '…'}
          detail={
            overview ? `${overview.messages.dropped} dropped · ${overview.messages.blocked} blocked · ${overview.messages.inFlight} in transit` : undefined
          }
        />
        <Tile
          label="Attacks rejected"
          value={overview ? `${overview.fixtures.rejected} / ${overview.fixtures.injected}` : '…'}
          detail={overview && overview.fixtures.accepted > 0 ? `${overview.fixtures.accepted} ACCEPTED` : 'tampering, replay, forged & revoked identities'}
          tone={overview && overview.fixtures.accepted > 0 ? 'bad' : 'ok'}
        />
        <Tile
          label="Galileo timing"
          value={timing ? (timing.estimatedUncertaintyNs === null ? 'none' : `${timing.estimatedUncertaintyNs.toFixed(0)} ns`) : '—'}
          detail={
            timing
              ? timing.spoofingUndetected
                ? `SPOOFED, undetected — true error ${timing.trueTimeErrorNs?.toFixed(0) ?? '?'} ns`
                : `${timing.mode} · ${timing.galileo.observedSatelliteIds.length} observed (${timing.galileo.observationSource})`
              : undefined
          }
          tone={timing?.spoofingUndetected ? 'bad' : timing?.mode === 'locked' ? 'ok' : timing?.mode === 'holdover' ? 'warn' : 'bad'}
        />
        <Tile label={<Term k="handover">Handovers</Term>} value={overview ? String(overview.handovers) : '…'} detail="antennas switching satellites" />
        <Tile label="Official datasets" value={datasets ? `${imported} / ${datasets.descriptors.length}` : '…'} detail="imported with provenance" />
      </section>

      {overview ? <TrafficChart traffic={overview.traffic} incidents={overview.incidents} durationS={overview.durationS} /> : null}

      {overview ? (
        <section className="overview-grid">
          <DelayChart traffic={overview.traffic} incidents={overview.incidents} durationS={overview.durationS} />
          {overview.timing.map((receiver) => (
            <TimingChart key={receiver.receiverId} timing={receiver} durationS={overview.durationS} nowS={overview.simTimeS} />
          ))}
          <AvailabilityStrips services={overview.services} durationS={overview.durationS} />
        </section>
      ) : null}

      {overview ? (
        <section>
          <h3 className="section">Why services fail right now</h3>
          <table className="grid">
            <thead>
              <tr>
                <th>Service</th>
                <th>Verdict</th>
                <th>Delivered</th>
                <th>p95 delay</th>
                <th>Requirements not met / unknown</th>
              </tr>
            </thead>
            <tbody>
              {overview.services.map((service) => (
                <tr key={service.serviceId}>
                  <td>{service.serviceName}</td>
                  <td>
                    <span className={`badge ${service.verdict}`}>
                      {STATUS_ICON[service.verdict]} {service.verdict}
                    </span>
                  </td>
                  <td className="mono">
                    {service.accepted}/{service.offered}
                  </td>
                  <td className="mono">{service.p95DelayMs === null ? '—' : `${service.p95DelayMs.toFixed(1)} ms`}</td>
                  <td>{[...service.failedRequirements, ...service.unknownRequirements.map((label) => `${label} (unknown)`)].join(' · ') || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {overview && overview.consumers.length > 0 ? (
        <section aria-label="Impact cascade">
          <h3 className="section">Impact cascade — satellite services → critical functions</h3>
          <div className="cascade">
            <div className="cascade-column">
              {overview.services.map((service) => {
                const up = service.availability.at(-1)?.[1] === 1;
                return (
                  <div key={service.serviceId} className={`cascade-node service ${up ? 'up' : 'down'}`}>
                    <span className="cascade-dot" aria-hidden="true" />
                    <span>{service.serviceName}</span>
                    <span className="cascade-state">{up ? 'UP' : 'DOWN'}</span>
                  </div>
                );
              })}
            </div>
            <div className="cascade-arrow" aria-hidden="true">
              ⟶
            </div>
            <div className="cascade-column">
              {overview.consumers.map((consumer) => (
                <div key={consumer.consumerId} className={`cascade-node consumer ${consumer.currentlyDown ? 'down' : 'up'}`}>
                  <div className="consumer-head">
                    <span className="sector-icon" aria-hidden="true">
                      {SECTOR_ICON[consumer.sector] ?? '◆'}
                    </span>
                    <span className="grow">{consumer.name}</span>
                    <span className="cascade-state">{consumer.currentlyDown ? 'DOWN' : 'UP'}</span>
                  </div>
                  <div className="consumer-deps">
                    {consumer.dependsOnServiceIds.map((serviceId) => {
                      const service = overview.services.find((candidate) => candidate.serviceId === serviceId);
                      const up = service?.availability.at(-1)?.[1] === 1;
                      return (
                        <span key={serviceId} className={`dep-chip ${up ? 'up' : 'down'}`}>
                          {service?.serviceName ?? serviceId}
                        </span>
                      );
                    })}
                  </div>
                  <div className="downtime-bar" title={`${consumer.downtimeS.toFixed(0)} s down of ${consumer.observedS.toFixed(0)} s observed`}>
                    <span style={{ width: `${consumer.observedS > 0 ? Math.min(100, (consumer.downtimeS / consumer.observedS) * 100) : 0}%` }} />
                  </div>
                  <div className="faint consumer-figures">
                    {consumer.downtimeS.toFixed(0)} s down · {consumer.outages} outage{consumer.outages === 1 ? '' : 's'} · longest{' '}
                    {consumer.longestOutageS.toFixed(0)} s · {consumer.exposureEur === null ? 'cost/h not set' : `exposure €${consumer.exposureEur.toFixed(0)}`}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      <SiteImagery scenario={scenario} />

      <section aria-label="Why this matters">
        <h3 className="section">Why this matters</h3>
        <div className="evidence-row">
          {EVIDENCE.map((item) => (
            <a key={item.title} className="evidence" href={item.sourceUrl} target="_blank" rel="noreferrer">
              <div className="evidence-figure">{item.figure}</div>
              <div className="evidence-title">{item.title}</div>
              <div className="faint">{item.sourceLabel} ↗</div>
            </a>
          ))}
        </div>
      </section>
    </div>
  );
}

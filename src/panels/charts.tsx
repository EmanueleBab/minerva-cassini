// Reusable, dependency-free SVG charts for the overview, link inspector and assessment.
// Every chart has a caption that says what it shows in plain words, a legend for
// every colour, and a hover readout with exact values (colour is never the only cue).

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { DirectionalLinkMetrics } from '../../shared/domain.ts';
import type { OverviewIncident, OverviewTrafficBucket } from '../../shared/overview.ts';
import type { VariantResultView } from '../api.ts';
import { GLOSSARY } from '../content/glossary.ts';

/** Dotted-underlined jargon with a plain-language explanation on hover/focus. */
export function Term({ k, children }: { k: string; children: ReactNode }) {
  return (
    <span className="term" tabIndex={0} title={GLOSSARY[k] ?? ''}>
      {children}
    </span>
  );
}

function useWidth(min = 320): [RefObject<HTMLDivElement | null>, number] {
  const frame = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(560);
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => entry && setWidth(Math.max(min, Math.round(entry.contentRect.width))));
    observer.observe(element);
    return () => observer.disconnect();
  }, [min]);
  return [frame, width];
}

const INCIDENT_LABEL: Record<string, string> = {
  gatewayOutage: 'Gateway outage',
  satelliteFailure: 'Satellite failure',
  terrestrialLinkCut: 'Fibre cut',
  receiverDegradation: 'Receiver degraded',
  timingReferenceLoss: 'Timing reference lost',
  sitePowerLoss: 'Power loss',
  credentialRevocation: 'Credential revoked',
  protectedMessageFixture: 'Attack message',
  trafficFlood: 'DDoS flood',
  groundStationRansomware: 'Ransomware',
  managementPlaneCompromise: 'Terminal wipe',
  gnssJamming: 'GNSS jamming',
  gnssSpoofing: 'GNSS spoofing',
};

export function incidentLabel(type: string): string {
  return INCIDENT_LABEL[type] ?? type;
}

function niceMax(value: number): number {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 2.5, 5, 10]) if (step * magnitude >= value) return step * magnitude;
  return 10 * magnitude;
}

const PAD = { left: 44, right: 12, top: 10, bottom: 24 };

/**
 * Incident timeline lanes on top of a stacked bar chart of what happened to the
 * messages sent in each time slice: delivered, lost (no route / capacity / deadline)
 * or rejected by a security check. Cause (incidents) and effect (traffic) share one
 * time axis.
 */
export function TrafficChart({ traffic, incidents, durationS }: { traffic: OverviewTrafficBucket[]; incidents: OverviewIncident[]; durationS: number }) {
  const [frame, W] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const windows = incidents.filter((incident) => incident.type !== 'protectedMessageFixture');
  const attacks = incidents.filter((incident) => incident.type === 'protectedMessageFixture');
  const laneH = 18;
  const lanes = Math.min(windows.length, 5);
  const top = PAD.top + (lanes > 0 ? lanes * (laneH + 4) + 6 : 0);
  const plotH = 170;
  const H = top + plotH + PAD.bottom;
  const x = (s: number) => PAD.left + (s / durationS) * (W - PAD.left - PAD.right);
  const maxTotal = niceMax(Math.max(1, ...traffic.map((b) => b.delivered + b.lost + b.rejected + b.inFlight)));
  const y = (v: number) => top + plotH - (v / maxTotal) * plotH;
  const hovered = hover === null ? null : (traffic[hover] ?? null);
  const activeAt = (bucket: OverviewTrafficBucket) =>
    windows.filter((incident) => incident.startS < bucket.endS && (incident.endS === null || incident.endS > bucket.startS)).map((incident) => incident.name);
  const totals = traffic.reduce((sum, b) => ({ delivered: sum.delivered + b.delivered, lost: sum.lost + b.lost, rejected: sum.rejected + b.rejected }), {
    delivered: 0,
    lost: 0,
    rejected: 0,
  });

  return (
    <figure className="chart chart-wide" ref={frame}>
      <figcaption>
        <strong>What happened to the traffic</strong>
        <span className="faint"> · messages sent in each time slice and their outcome · incidents shown above on the same clock</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Messages per time slice by outcome, with incidents" onMouseLeave={() => setHover(null)}>
        <defs>
          <pattern id="hatch-lost" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="5" height="5" fill="var(--bad)" />
            <line x1="0" y1="0" x2="0" y2="5" stroke="rgba(0,0,0,.4)" strokeWidth="2" />
          </pattern>
        </defs>
        {windows.slice(0, lanes).map((incident, index) => {
          const x0 = x(incident.startS);
          const x1 = x(incident.endS ?? durationS);
          const laneY = PAD.top + index * (laneH + 4);
          return (
            <g key={incident.id}>
              <rect x={x0} y={top} width={Math.max(2, x1 - x0)} height={plotH} className="incident-shade" />
              <rect x={x0} y={laneY} width={Math.max(4, x1 - x0)} height={laneH} rx={3} className={`incident-bar ${incident.active ? 'active' : ''}`} />
              <text x={Math.min(x0 + 6, W - PAD.right - 4)} y={laneY + 13} className="incident-text">
                {incidentLabel(incident.type)} · {incident.name}
                {incident.active ? ' (ongoing)' : ''}
              </text>
            </g>
          );
        })}
        {[0, maxTotal / 2, maxTotal].map((tick) => (
          <g key={tick}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(tick)} y2={y(tick)} className="grid" />
            <text x={PAD.left - 6} y={y(tick) + 4} textAnchor="end" className="axis">
              {Math.round(tick)}
            </text>
          </g>
        ))}
        {traffic.map((bucket, index) => {
          const bx = x(bucket.startS) + 1;
          const bw = Math.max(1, x(bucket.endS) - x(bucket.startS) - 2);
          const parts: Array<[number, string]> = [
            [bucket.delivered, 'var(--ok)'],
            [bucket.lost, 'url(#hatch-lost)'],
            [bucket.rejected, 'var(--warn)'],
            [bucket.inFlight, 'var(--surface-3)'],
          ];
          let base = 0;
          return (
            <g key={bucket.startS} onMouseEnter={() => setHover(index)}>
              <rect x={bx - 1} y={top} width={bw + 2} height={plotH} fill="transparent" />
              {parts.map(([value, fill], partIndex) => {
                if (value <= 0) return null;
                const y0 = y(base);
                base += value;
                const y1 = y(base);
                return <rect key={partIndex} x={bx} y={y1} width={bw} height={Math.max(0, y0 - y1 - 1)} fill={fill} rx={1} />;
              })}
              {hover === index ? <rect x={bx - 1} y={top} width={bw + 2} height={plotH} className="hover-outline" /> : null}
            </g>
          );
        })}
        {attacks.map((attack) => (
          <g key={attack.id}>
            <line x1={x(attack.startS)} x2={x(attack.startS)} y1={top} y2={top + plotH} className="attack-marker" />
            <text x={x(attack.startS)} y={top + 10} textAnchor="middle" className="attack-glyph">
              ⚔
            </text>
          </g>
        ))}
        <text x={PAD.left} y={H - 6} className="axis">
          T+0 s
        </text>
        <text x={W - PAD.right} y={H - 6} textAnchor="end" className="axis">
          T+{durationS} s
        </text>
      </svg>
      <div className="legend-row">
        <span>
          <i className="swatch-box" style={{ background: 'var(--ok)' }} /> delivered ({totals.delivered})
        </span>
        <span>
          <i className="swatch-box hatched" /> lost — no route, no capacity or too late ({totals.lost})
        </span>
        <span>
          <i className="swatch-box" style={{ background: 'var(--warn)' }} /> rejected by a security check ({totals.rejected})
        </span>
        {attacks.length > 0 ? <span>⚔ attack message injected</span> : null}
      </div>
      <div className="chart-readout" aria-live="polite">
        {hovered
          ? `T+${hovered.startS}–${hovered.endS} s · ${hovered.delivered} delivered · ${hovered.lost} lost · ${hovered.rejected} rejected${hovered.inFlight ? ` · ${hovered.inFlight} in transit` : ''}${activeAt(hovered).length ? ` · during: ${activeAt(hovered).join(', ')}` : ''}`
          : traffic.length === 0
            ? 'Press ▶ Run to start sending traffic.'
            : 'Hover a bar for exact numbers'}
      </div>
    </figure>
  );
}

/** Median and 95th-percentile delivery delay per time slice. */
export function DelayChart({ traffic, incidents, durationS }: { traffic: OverviewTrafficBucket[]; incidents: OverviewIncident[]; durationS: number }) {
  const [frame, W] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const H = 190;
  const plotH = H - PAD.top - PAD.bottom;
  const x = (s: number) => PAD.left + (s / durationS) * (W - PAD.left - PAD.right);
  const values = traffic.flatMap((b) => [b.p95DelayMs, b.p50DelayMs]).filter((v): v is number => v !== null);
  const maxValue = niceMax(Math.max(10, ...values) * 1.1);
  const y = (ms: number) => PAD.top + plotH - (ms / maxValue) * plotH;
  const mid = (b: OverviewTrafficBucket) => (b.startS + b.endS) / 2;
  const line = (pick: (b: OverviewTrafficBucket) => number | null) => {
    let path = '';
    let pen = false;
    for (const bucket of traffic) {
      const value = pick(bucket);
      if (value === null) {
        pen = false;
        continue;
      }
      path += `${pen ? 'L' : 'M'}${x(mid(bucket)).toFixed(1)},${y(value).toFixed(1)}`;
      pen = true;
    }
    return path;
  };
  const hovered = hover === null ? null : (traffic[hover] ?? null);
  return (
    <figure className="chart" ref={frame}>
      <figcaption>
        <strong>How long messages took</strong>
        <span className="faint">
          {' '}
          · delivery delay in ms · solid = <Term k="p95">95th percentile</Term> · dashed = median
        </span>
      </figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Delivery delay over time"
        onMouseMove={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect();
          const seconds = ((((event.clientX - bounds.left) / bounds.width) * W - PAD.left) / (W - PAD.left - PAD.right)) * durationS;
          const index = traffic.findIndex((b) => seconds >= b.startS && seconds < b.endS);
          setHover(index >= 0 ? index : null);
        }}
        onMouseLeave={() => setHover(null)}
      >
        {incidents
          .filter((incident) => incident.type !== 'protectedMessageFixture')
          .map((incident) => (
            <rect
              key={incident.id}
              x={x(incident.startS)}
              y={PAD.top}
              width={Math.max(2, x(incident.endS ?? durationS) - x(incident.startS))}
              height={plotH}
              className="incident-shade"
            />
          ))}
        {[0, maxValue / 2, maxValue].map((tick) => (
          <g key={tick}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(tick)} y2={y(tick)} className="grid" />
            <text x={PAD.left - 6} y={y(tick) + 4} textAnchor="end" className="axis">
              {tick >= 1000 ? `${(tick / 1000).toFixed(1)}s` : Number.isInteger(tick) ? tick : tick.toFixed(1)}
            </text>
          </g>
        ))}
        <path d={line((b) => b.p50DelayMs)} className="series dashed" />
        <path d={line((b) => b.p95DelayMs)} className="series" />
        {hovered ? (
          <g>
            <line x1={x(mid(hovered))} x2={x(mid(hovered))} y1={PAD.top} y2={PAD.top + plotH} className="crosshair" />
            {hovered.p95DelayMs !== null ? <circle cx={x(mid(hovered))} cy={y(hovered.p95DelayMs)} r={4} className="point" /> : null}
          </g>
        ) : null}
        <text x={PAD.left} y={H - 6} className="axis">
          T+0 s
        </text>
        <text x={W - PAD.right} y={H - 6} textAnchor="end" className="axis">
          T+{durationS} s
        </text>
      </svg>
      <div className="chart-readout" aria-live="polite">
        {hovered
          ? `T+${hovered.startS}–${hovered.endS} s · median ${hovered.p50DelayMs?.toFixed(0) ?? '—'} ms · 95 % within ${hovered.p95DelayMs?.toFixed(0) ?? '—'} ms`
          : 'Shaded = incident active. Hover for values'}
      </div>
    </figure>
  );
}

/**
 * Link health: how much signal is left over (margin) and what the weather costs,
 * as a gauge plus a stacked loss bar, with a one-sentence verdict.
 */
export function LinkHealth({ metrics }: { metrics: DirectionalLinkMetrics }) {
  const rain = metrics.rainAttenuationDb ?? 0;
  const cloud = metrics.cloudAttenuationDb ?? 0;
  const scint = metrics.scintillationFadeDb ?? 0;
  const weather = rain + cloud + scint;
  const margin = metrics.marginDb;
  const gaugeMin = -5;
  const gaugeMax = 20;
  const pos = (db: number) => `${((Math.min(gaugeMax, Math.max(gaugeMin, db)) - gaugeMin) / (gaugeMax - gaugeMin)) * 100}%`;
  const verdict =
    margin === null
      ? 'No signal budget for this link (not a radio link, or no geometry yet).'
      : margin < 0
        ? `Link down: the signal is ${Math.abs(margin).toFixed(1)} dB short of the minimum.`
        : margin < 3
          ? `Fragile: only ${margin.toFixed(1)} dB to spare — a little more rain will cut it.`
          : `Healthy: ${margin.toFixed(1)} dB of signal to spare.`;
  const biggest = [
    ['rain', rain],
    ['clouds', cloud],
    ['scintillation', scint],
  ].sort((a, b) => Number(b[1]) - Number(a[1]))[0];
  const scale = Math.max(3, weather);
  return (
    <div className="link-health">
      <div className={`link-verdict ${margin === null ? 'unknown' : margin < 0 ? 'bad' : margin < 3 ? 'warn' : 'ok'}`}>
        {margin === null ? '?' : margin < 0 ? '✕' : margin < 3 ? '!' : '✓'} {verdict}
      </div>
      {margin !== null ? (
        <div className="gauge" aria-label={`Link margin ${margin.toFixed(1)} dB`}>
          <div className="gauge-track">
            <span className="gauge-zone bad" style={{ left: 0, width: pos(0) }} />
            <span className="gauge-zone warn" style={{ left: pos(0), width: `calc(${pos(3)} - ${pos(0)})` }} />
            <span className="gauge-zone ok" style={{ left: pos(3), right: 0 }} />
            <span className="gauge-needle" style={{ left: pos(margin) }} />
          </div>
          <div className="gauge-scale mono">
            <span>{gaugeMin} dB</span>
            <span style={{ position: 'absolute', left: pos(0) }}>0</span>
            <span>+{gaugeMax} dB</span>
          </div>
          <div className="faint">
            <Term k="margin">Margin</Term> {margin.toFixed(1)} dB · <Term k="modcod">MODCOD</Term> {metrics.modcodId ?? 'none'}
          </div>
        </div>
      ) : null}
      {metrics.frequencyGHz !== null ? (
        <div className="weather-bar">
          <div className="faint">
            Weather is taking <strong>{weather.toFixed(2)} dB</strong>
            {weather > 0.05 && biggest ? ` — mostly ${biggest[0]}` : ' — clear sky'}
          </div>
          <div className="stack-bar" role="img" aria-label={`Rain ${rain.toFixed(2)} dB, cloud ${cloud.toFixed(2)} dB, scintillation ${scint.toFixed(2)} dB`}>
            <span className="seg rain" style={{ width: `${(rain / scale) * 100}%` }} title={`Rain ${rain.toFixed(2)} dB`} />
            <span className="seg cloud" style={{ width: `${(cloud / scale) * 100}%` }} title={`Cloud ${cloud.toFixed(2)} dB`} />
            <span className="seg scint" style={{ width: `${(scint / scale) * 100}%` }} title={`Scintillation ${scint.toFixed(2)} dB`} />
          </div>
          <div className="legend-row">
            <span>
              <i className="swatch-box seg rain" /> <Term k="rain">rain</Term> {rain.toFixed(2)}
            </span>
            <span>
              <i className="swatch-box seg cloud" /> <Term k="cloud">cloud</Term> {cloud.toFixed(2)}
            </span>
            <span>
              <i className="swatch-box seg scint" /> <Term k="scintillation">scintillation</Term> {scint.toFixed(2)}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Ranks the assessed configurations by how much critical-function downtime they
 * leave, with contracts met and cost exposure, and states the best option in words.
 */
export function ConfigRanking({ variants, onSelect }: { variants: VariantResultView[]; onSelect: (id: string) => void }) {
  const completed = variants.filter((variant) => variant.status === 'completed');
  if (completed.length === 0) return null;
  const rows = completed
    .map((variant) => {
      const consumers = variant.consumers ?? [];
      const downtime = consumers.reduce((sum, consumer) => sum + consumer.downtimeS, 0);
      const exposure = consumers.some((consumer) => consumer.exposureEur !== null)
        ? consumers.reduce((sum, consumer) => sum + (consumer.exposureEur ?? 0), 0)
        : null;
      const met = variant.services.filter((service) => service.verdict === 'Passed').length;
      return { variant, downtime, exposure, met, total: variant.services.length };
    })
    .sort((a, b) => b.met / b.total - a.met / a.total || a.downtime - b.downtime);
  const maxDowntime = Math.max(1, ...rows.map((row) => row.downtime));
  const reference = rows.find((row) => row.variant.variant.id === 'reference');
  const best = rows[0];
  const allPass = rows.filter((row) => row.variant.verdict === 'Passed');
  return (
    <figure className="chart">
      <figcaption>
        <strong>Which design survives best?</strong>
        <span className="faint">
          {' '}
          · same attacks, weather and traffic for every design · shorter bar = less downtime for the critical functions that depend on it
        </span>
      </figcaption>
      {best ? (
        <div className="recommendation">
          {allPass.length > 0 ? (
            <>
              ✓ <strong>{allPass.map((row) => row.variant.variant.name).join(', ')}</strong> {allPass.length === 1 ? 'is the only design that keeps' : 'keep'}{' '}
              every service contract.
            </>
          ) : (
            <>
              ! No design keeps every contract. Best: <strong>{best.variant.variant.name}</strong> ({best.met}/{best.total} services).
            </>
          )}
          {reference && best !== reference ? (
            <>
              {' '}
              Compared with today's network ({reference.variant.variant.name}) it cuts critical downtime from {reference.downtime.toFixed(0)} s to{' '}
              {best.downtime.toFixed(0)} s.
            </>
          ) : null}
        </div>
      ) : null}
      <div className="rank-list">
        {rows.map((row) => (
          <button key={row.variant.variant.id} className="rank-row" onClick={() => onSelect(row.variant.variant.id)} title={row.variant.variant.description}>
            <span className="rank-name">
              <span className={`badge ${row.variant.verdict ?? 'Unknown'}`}>
                {row.met}/{row.total}
              </span>{' '}
              {row.variant.variant.name}
            </span>
            <span className="rank-bar">
              <span style={{ width: `${Math.max(0.5, (row.downtime / maxDowntime) * 100)}%` }} className={row.downtime === 0 ? 'zero' : ''} />
            </span>
            <span className="rank-figure mono">
              {row.downtime.toFixed(0)} s{row.exposure !== null ? ` · €${Math.round(row.exposure).toLocaleString('en')}` : ''}
            </span>
          </button>
        ))}
      </div>
      <div className="legend-row">
        <span className="faint">
          Badge = service contracts kept · bar = total critical-function downtime · € = exposure from the downtime costs set in Design. Click a row for details.
        </span>
      </div>
    </figure>
  );
}

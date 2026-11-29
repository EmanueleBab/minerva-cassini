// Packet inspector for one message: overview, route and hops, processing steps, protected headers,
// security checks, the real encoded bytes and performance figures.

import { useState } from 'react';
import type { MessageRecord, TraceEvent } from '../../shared/domain.ts';
import { bitsPerSecond, fixed, hexDump, seconds } from '../format.ts';

interface Props {
  message: MessageRecord;
  trace: TraceEvent[];
  onSelectLink: (linkId: string) => void;
}

const TABS = ['Overview', 'Route', 'Processing', 'Headers', 'Security', 'Bytes', 'Performance'] as const;
type Tab = (typeof TABS)[number];

export function PacketInspector({ message, trace, onSelectLink }: Props) {
  const [tab, setTab] = useState<Tab>('Overview');
  const delivered = message.completedAtMs !== null && message.status === 'accepted' ? message.completedAtMs - message.createdAtMs : null;
  const hops = message.attempts.flatMap((attempt) => attempt.hops.filter(Boolean));
  const modelledTotals = hops.reduce(
    (totals, hop) => ({
      queueing: totals.queueing + hop.queueingDelayMs,
      transmission: totals.transmission + hop.transmissionDelayMs,
      propagation: totals.propagation + hop.propagationDelayMs,
    }),
    { queueing: 0, transmission: 0, propagation: 0 },
  );

  return (
    <div role="region" aria-label="Packet inspector">
      <div className="panel-tabs" role="tablist">
        {TABS.map((name) => (
          <button key={name} role="tab" aria-selected={tab === name} onClick={() => setTab(name)}>
            {name}
          </button>
        ))}
      </div>
      <div style={{ padding: 8 }}>
        {tab === 'Overview' && (
          <dl className="kv">
            <dt>Message</dt>
            <dd>{message.id}</dd>
            <dt>Service</dt>
            <dd>{message.serviceId}</dd>
            <dt>Sender → recipient</dt>
            <dd>
              {message.sourceNodeId} → {message.destinationNodeId}
            </dd>
            <dt>State</dt>
            <dd>
              <span className={`badge ${message.status}`}>{message.status}</span> {message.statusReason}
            </dd>
            <dt>Kind</dt>
            <dd>
              {message.handshake
                ? 'key-establishment handshake (loads the network; excluded from service metrics)'
                : (message.fixture ?? 'service message (genuine traffic)')}
            </dd>
            <dt>Security profile</dt>
            <dd>{message.cryptoProfile}</dd>
            <dt>Payload</dt>
            <dd>{message.payloadBytes} B</dd>
            <dt>Protected message</dt>
            <dd>
              {message.protectedBytes} B ({message.cryptographicOverheadBytes} B cryptographic overhead)
            </dd>
            <dt>Transmitted</dt>
            <dd>{message.transmittedBytes} B incl. routing envelope</dd>
            <dt>Created</dt>
            <dd>T+{seconds(message.createdAtMs)} s</dd>
            <dt>Deadline</dt>
            <dd>T+{seconds(message.deadlineAtMs)} s</dd>
            <dt>Delivery delay</dt>
            <dd>{fixed(delivered, 3, 'ms')}</dd>
            <dt>Attempts</dt>
            <dd>{message.attempts.length}</dd>
            <dt>Queued</dt>
            <dd>{fixed(message.queuedDurationMs, 0, 'ms')}</dd>
          </dl>
        )}
        {tab === 'Route' && (
          <div>
            {message.attempts.length === 0 && <p className="muted">No transmission attempt (message {message.status}).</p>}
            {message.attempts.map((attempt) => (
              <div key={attempt.id} style={{ marginBottom: 10 }}>
                <h3 className="section">
                  {attempt.id} · from {attempt.fromNodeId} · {attempt.outcome}
                </h3>
                <table className="grid">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Link (exact id)</th>
                      <th>From → to</th>
                      <th>Band / MODCOD</th>
                      <th>Capacity</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {attempt.routeLinkIds.map((linkId, index) => {
                      const hop = attempt.hops[index];
                      return (
                        <tr key={linkId + index} className="selectable" onClick={() => onSelectLink(linkId)}>
                          <td>{index + 1}</td>
                          <td className="mono">{linkId}</td>
                          <td className="mono">{hop ? `${hop.fromId} → ${hop.toId}` : '—'}</td>
                          <td>{hop ? `${hop.band ?? hop.linkKind} ${hop.modcodId ?? ''}` : '—'}</td>
                          <td className="mono">{hop ? bitsPerSecond(hop.capacityBitsPerSecond) : '—'}</td>
                          <td>
                            <span className={`badge ${hop?.status === 'delivered' ? 'ok' : hop?.status === 'interrupted' ? 'bad' : 'unknown'}`}>
                              {hop?.status ?? 'not reached'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ))}
            <h3 className="section">Lifecycle events</h3>
            <div className="timeline">
              {trace.map((event) => (
                <div className="step" key={event.sequence}>
                  <span>{seconds(event.simTimeMs)}</span>
                  <span className="muted">{event.kind}</span>
                  <span>{event.summary}</span>
                </div>
              ))}
            </div>
          </div>
        )}
        {tab === 'Processing' && (
          <table className="grid">
            <thead>
              <tr>
                <th>Operation</th>
                <th>Result</th>
                <th>Measured</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {message.processing.map((step, index) => (
                <tr key={index}>
                  <td>{step.operation}</td>
                  <td>
                    <span className={`badge ${step.result === 'ok' ? 'ok' : 'bad'}`}>{step.result}</span>
                  </td>
                  <td className="mono">{step.measuredMs.toFixed(4)} ms</td>
                  <td>{step.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {tab === 'Headers' && (
          <>
            <table className="grid">
              <thead>
                <tr>
                  <th>Field (MNRV v1)</th>
                  <th>Value</th>
                  <th>Protection</th>
                </tr>
              </thead>
              <tbody>
                {message.headers.map((header) => (
                  <tr key={header.field}>
                    <td className="mono">{header.field}</td>
                    <td className="mono">{header.value}</td>
                    <td>{header.authenticated ? 'AEAD AAD + signature' : 'unauthenticated'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="callout info">
              Routing envelope (attempt id, route, hop index; {message.transmittedBytes - message.protectedBytes} B modelled) is mutable and outside the
              authenticated bytes. No Ethernet/IP/transport headers are simulated.
            </div>
          </>
        )}
        {tab === 'Security' && (
          <table className="grid">
            <thead>
              <tr>
                <th>Check (destination)</th>
                <th>Result</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {message.security.length === 0 && (
                <tr>
                  <td colSpan={3} className="muted">
                    Not yet verified at destination.
                  </td>
                </tr>
              )}
              {message.security.map((outcome) => (
                <tr key={outcome.check}>
                  <td>{outcome.check}</td>
                  <td>
                    <span className={`badge ${outcome.result}`}>{outcome.result}</span>
                  </td>
                  <td>{outcome.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {tab === 'Bytes' && message.handshake && (
          <p className="muted">
            Key-establishment message of {message.payloadBytes} B ({message.cryptoProfile}: X25519 public key / ML-KEM-768 ciphertext at their real encoded
            sizes). Only its size and route are simulated; the key material is not displayed.
          </p>
        )}
        {tab === 'Bytes' && !message.handshake && (
          <>
            <p className="muted">
              Actual encoded protected message ({message.protectedBytes} B; first {Math.min(512, message.protectedBytes)} B shown). Payload is ciphertext; no
              keys are ever exposed.
            </p>
            <div className="hex">{hexDump(message.bytesHex.slice(0, 1024))}</div>
          </>
        )}
        {tab === 'Performance' && (
          <>
            <h3 className="section">Measured computation (wall clock, this machine)</h3>
            <dl className="kv">
              {message.processing.flatMap((step, index) => [
                <dt key={`k${index}`}>{step.operation}</dt>,
                <dd key={`v${index}`}>{step.measuredMs.toFixed(4)} ms</dd>,
              ])}
            </dl>
            <h3 className="section">Modelled communication time (simulation)</h3>
            <dl className="kv">
              <dt>Queueing</dt>
              <dd>{modelledTotals.queueing.toFixed(4)} ms</dd>
              <dt>Transmission</dt>
              <dd>{modelledTotals.transmission.toFixed(4)} ms</dd>
              <dt>Propagation</dt>
              <dd>{modelledTotals.propagation.toFixed(4)} ms</dd>
              <dt>End-to-end</dt>
              <dd>{fixed(delivered, 4, 'ms')} (includes modelled crypto processing parameters)</dd>
            </dl>
            <h3 className="section">Per hop</h3>
            <table className="grid">
              <thead>
                <tr>
                  <th>Link</th>
                  <th>Range</th>
                  <th>Elev.</th>
                  <th>Es/N0</th>
                  <th>Margin</th>
                  <th>Rain</th>
                  <th>Queue</th>
                  <th>Tx</th>
                  <th>Prop</th>
                </tr>
              </thead>
              <tbody>
                {hops.map((hop, index) => (
                  <tr key={index}>
                    <td className="mono">{hop.linkId}</td>
                    <td className="mono">{fixed(hop.rangeM / 1000, 0, 'km')}</td>
                    <td className="mono">{fixed(hop.elevationDeg, 1, '°')}</td>
                    <td className="mono">{fixed(hop.esN0Db, 1, 'dB')}</td>
                    <td className="mono">{fixed(hop.marginDb, 1, 'dB')}</td>
                    <td className="mono">{fixed(hop.rainAttenuationDb, 1, 'dB')}</td>
                    <td className="mono">{hop.queueingDelayMs.toFixed(3)}</td>
                    <td className="mono">{hop.transmissionDelayMs.toFixed(3)}</td>
                    <td className="mono">{hop.propagationDelayMs.toFixed(3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </div>
  );
}

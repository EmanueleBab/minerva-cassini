// Packet X-ray: the followed packet's route (hop by hop), its cryptographic steps and its real encoded
// bytes, revealed in step with the slow-motion replay on the globe. Destination-side results (signature
// verification, decryption, security checks) appear only once the replayed packet has arrived.

import type { MessageRecord, Scenario } from '../../../shared/domain.ts';
import { flightMs, REPLAY_WALL_MS, replayHop, serviceColour } from '../../views/pitchShared.ts';

const PROFILE_NAME: Record<string, string> = {
  classical: 'Classical (X25519 · Ed25519 · AES-256-GCM)',
  'post-quantum': 'Post-quantum (ML-KEM-768 · ML-DSA-65)',
  hybrid: 'Hybrid (classical + PQ)',
};

/** Bytes shown before the packet leaves (fraction of the first 512 B) and at most. */
const BYTES_SHOWN_AT_START = 0.15;
const BYTES_SHOWN_MAX = 512;

/** Hex-dump lines: offset, 16 hex pairs and their printable ASCII. */
function hexLines(hex: string, bytes: number): Array<{ offset: string; hex: string; ascii: string }> {
  const lines = [];
  for (let offset = 0; offset < Math.min(bytes, hex.length / 2); offset += 16) {
    const pairs = hex.slice(offset * 2, Math.min(bytes, offset + 16) * 2).match(/../g) ?? [];
    const ascii = pairs.map((pair) => {
      const code = parseInt(pair, 16);
      return code >= 32 && code < 127 ? String.fromCharCode(code) : '·';
    });
    lines.push({ offset: offset.toString(16).padStart(4, '0'), hex: pairs.join(' '), ascii: ascii.join('') });
  }
  return lines;
}

function linkKindLabel(kind: string): string {
  return kind === 'ground-satellite' ? 'uplink/downlink' : kind === 'inter-satellite' ? 'optical ISL' : 'fibre';
}

/** One-line state of the packet: in flight (by replay position) until it arrives, then the engine's verdict. */
function verdictOf(message: MessageRecord, finished: boolean, hopIndex: number | null, hopCount: number): { text: string; tone: 'live' | 'ok' | 'bad' } {
  if (!finished || message.status === 'in-flight' || message.status === 'queued' || message.status === 'created') {
    if (hopIndex !== null) return { text: `In flight — hop ${hopIndex + 1}/${hopCount}`, tone: 'live' };
    return { text: message.status === 'queued' ? 'Queued' : 'Leaving the source', tone: 'live' };
  }
  if (message.status === 'accepted') return { text: '✓ Verified & accepted', tone: 'ok' };
  return { text: `✕ ${message.status === 'rejected' ? 'Rejected' : 'Dropped'} — ${message.statusReason}`, tone: 'bad' };
}

export function PacketXray({ message, scenario, progress: replayProgress }: { message: MessageRecord; scenario: Scenario; progress: number }) {
  const hops = message.attempts.at(-1)?.hops ?? [];
  const at = replayHop(message, replayProgress);
  const finished = replayProgress >= 1;
  const progress = Math.min(1, Math.max(0, replayProgress));
  const slowMotion = Math.round(REPLAY_WALL_MS / Math.max(0.001, flightMs(message)));
  const shownBytes = Math.max(
    16,
    Math.floor(Math.min(message.protectedBytes, BYTES_SHOWN_MAX) * (BYTES_SHOWN_AT_START + (1 - BYTES_SHOWN_AT_START) * progress)),
  );
  const service = scenario.services.find((candidate) => candidate.id === message.serviceId);
  const lightTimeMs = hops.reduce((sum, hop) => sum + hop.propagationDelayMs, 0);
  const distanceKm = hops.reduce((sum, hop) => sum + hop.rangeM, 0) / 1000;
  const verdict = verdictOf(message, finished, at?.index ?? null, hops.length);

  return (
    <section className="pitch-card xray" aria-label="Packet X-ray">
      <header className="xray-head">
        <span className="swatch-dot" style={{ background: serviceColour(scenario, message.serviceId) }} />
        <div>
          <div className="pitch-kicker">Packet X-ray · {message.id}</div>
          <div className="xray-title">{service?.name ?? message.serviceId}</div>
        </div>
      </header>
      <div className={`xray-verdict ${verdict.tone}`}>{verdict.text}</div>
      <div className="xray-figures mono">
        <span>{message.payloadBytes} B payload</span>
        <span>{message.protectedBytes} B protected</span>
        <span>{hops.length} hops</span>
        <span>{Math.round(distanceKm).toLocaleString('en')} km</span>
        <span>{lightTimeMs.toFixed(1)} ms light-time</span>
        <span className="slowmo">slow motion ×{slowMotion.toLocaleString('en')}</span>
      </div>

      <ol className="xray-hops">
        {hops.map((hop, index) => {
          const state = finished || (at && index < at.index) ? 'done' : at && index === at.index ? 'now' : 'next';
          return (
            <li key={`${hop.linkId}-${index}`} className={state}>
              <span className="hop-dot" />
              <span className="hop-name">
                {hop.fromId} → {hop.toId}
              </span>
              <span className="hop-kind">{linkKindLabel(hop.linkKind)}</span>
              <span className="mono hop-ms">{(hop.propagationDelayMs + hop.transmissionDelayMs).toFixed(1)} ms</span>
            </li>
          );
        })}
      </ol>

      <div className="xray-crypto">
        <div className="pitch-kicker">{PROFILE_NAME[message.cryptoProfile] ?? message.cryptoProfile}</div>
        <ul>
          {message.processing
            .filter((step) => finished || !/verify|decrypt/i.test(step.operation))
            .slice(0, 5)
            .map((step) => (
              <li key={step.operation} className={step.result}>
                {step.result === 'ok' ? '✓' : '✕'} {step.operation}
                <span className="faint"> {step.measuredMs > 0 ? `${step.measuredMs.toFixed(2)} ms` : ''}</span>
              </li>
            ))}
          {finished
            ? message.security.map((outcome) => (
                <li key={outcome.check} className={outcome.result === 'passed' ? 'ok' : outcome.result === 'failed' ? 'failed' : 'pending'}>
                  {outcome.result === 'passed' ? '✓' : outcome.result === 'failed' ? '✕' : '·'} {outcome.check}
                </li>
              ))
            : null}
        </ul>
      </div>

      <div className="xray-bytes" aria-label="Encoded bytes">
        <div className="pitch-kicker">
          Real encoded bytes · {Math.min(shownBytes, message.protectedBytes)} / {message.protectedBytes} B
        </div>
        <pre className="hexstream">
          {hexLines(message.bytesHex, shownBytes).map((line) => (
            <div key={line.offset}>
              <span className="hex-offset">{line.offset}</span> {line.hex.padEnd(47)} <span className="hex-ascii">{line.ascii}</span>
            </div>
          ))}
        </pre>
      </div>
    </section>
  );
}

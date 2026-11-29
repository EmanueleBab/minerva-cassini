// Full-screen cards of the pitch: the intro (before the run starts: what the audience will see) and the
// finale (after the run: totals and the contracts that broke, from the same /api/overview payload).

import type { EngineSnapshot, Scenario } from '../../../shared/domain.ts';
import type { MissionOverview } from '../../../shared/overview.ts';
import wordmark from '../../assets/minerva-wordmark-480.png';
import { verifiedFileCount } from '../../views/pitchShared.ts';
import { ACT_ICON, type Act } from '../../views/pitchStory.ts';

export function IntroCard({ acts, scenario, onPlay }: { acts: Act[]; scenario: Scenario; onPlay: () => void }) {
  const realSatellites = scenario.satellites.filter((satellite) => satellite.provenance === 'Official').length;
  return (
    <div className="pitch-overlay">
      <div className="pitch-overlay-card">
        <img className="pitch-overlay-logo" src={wordmark} alt="MINERVA" />
        <div className="pitch-kicker">Live resilience simulation</div>
        <h1>Can Europe’s space ground segment survive a bad day?</h1>
        <p>
          {scenario.groundNodes.length} real ground-segment sites · {realSatellites} real satellites (OneWeb orbits from CelesTrak, Galileo from the GSC
          almanac) · real Copernicus weather and files · real cryptography on every packet.
        </p>
        <ol className="intro-acts">
          {acts.map((act) => (
            <li key={act.id}>
              <span className="mono">T+{act.startS}s</span> {ACT_ICON[act.kind]} {act.title}
            </li>
          ))}
        </ol>
        <button className="btn primary pitch-cta" onClick={onPlay}>
          ▶ Play the pitch
        </button>
      </div>
    </div>
  );
}

function Figure({ value, label }: { value: string | number; label: string }) {
  return (
    <div>
      <b>{typeof value === 'number' ? value.toLocaleString('en') : value}</b>
      <span>{label}</span>
    </div>
  );
}

export function FinaleCard({
  overview,
  snapshot,
  onReplay,
  onAssess,
}: {
  overview: MissionOverview | null;
  snapshot: EngineSnapshot;
  onReplay: () => void;
  onAssess: () => void;
}) {
  const services = overview?.services ?? [];
  const failed = services.filter((service) => service.verdict === 'Failed');
  const timingFailed = failed.some((service) => service.failedRequirements.some((label) => /timing/i.test(label)));
  return (
    <div className="pitch-overlay">
      <div className="pitch-overlay-card finale">
        <img className="pitch-overlay-logo" src={wordmark} alt="MINERVA" />
        <div className="pitch-kicker">10 minutes of operations · {snapshot.activeIncidents.length === 0 ? 'all attacks over' : 'end of run'}</div>
        <h1>What the network went through</h1>
        <div className="finale-grid">
          <Figure value={overview?.messages.accepted ?? 0} label="messages delivered" />
          <Figure value={overview?.fixtures.rejected ?? 0} label="forged messages rejected" />
          <Figure value={overview?.fixtures.accepted ?? 0} label="forgeries accepted" />
          <Figure value={verifiedFileCount(snapshot)} label="Copernicus files verified" />
          <Figure value={overview?.handovers ?? 0} label="satellite handovers" />
          <Figure value={`${services.length - failed.length}/${services.length}`} label="service contracts kept" />
        </div>
        <ul className="finale-findings">
          {failed.map((service) => (
            <li key={service.serviceId}>
              ✕ <strong>{service.serviceName.split(' — ')[0]}</strong>: {service.failedRequirements[0]}
            </li>
          ))}
          {timingFailed ? <li>⏱ The meaconing replay fooled OSNMA: only an independent clock detects it — compare designs in Assess.</li> : null}
          {failed.length === 0 ? <li>✓ Every service contract held.</li> : null}
        </ul>
        <div className="finale-actions">
          <button className="btn primary" onClick={onAssess}>
            Which design fixes this? → Assess
          </button>
          <button className="btn" onClick={onReplay}>
            ↺ Replay the pitch
          </button>
        </div>
      </div>
    </div>
  );
}

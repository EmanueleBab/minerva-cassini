// Left column of the pitch: the act(s) happening now — each as Attack → Detected → Response → Impact,
// computed live in pitchStory.ts — plus the next act, and the engine's own event log.

import type { EngineSnapshot, Scenario } from '../../../shared/domain.ts';
import type { MissionOverview } from '../../../shared/overview.ts';
import { ACT_ICON, actStatus, type Act } from '../../views/pitchStory.ts';

/** Seconds an act card stays after its act ends, so the outcome can be read. */
const ACT_LINGER_S = 4;
/** Engine log lines shown in the feed. */
const FEED_LENGTH = 9;

const LOG_ICON: Record<string, string> = { security: '🛡', incident: '⚠', timing: '⏱', communication: '⇄', engine: '⚙', environment: '☔' };

function ActCard({ act, snapshot, scenario, overview }: { act: Act; snapshot: EngineSnapshot; scenario: Scenario; overview: MissionOverview | null }) {
  const status = actStatus(act, snapshot, scenario, overview);
  return (
    <div className={`act-card ${status.tone}`}>
      <div className="act-head">
        <span className="act-icon" aria-hidden="true">
          {ACT_ICON[act.kind]}
        </span>
        <div>
          <div className="pitch-kicker">
            T+{act.startS}–{act.endS} s
          </div>
          <div className="story-title">{act.title}</div>
        </div>
      </div>
      <dl className="act-steps">
        <dt>Attack</dt>
        <dd>{status.attack}</dd>
        <dt>Detected</dt>
        <dd>{status.detection}</dd>
        <dt>Response</dt>
        <dd>{status.response}</dd>
        <dt>Impact</dt>
        <dd className={status.tone}>{status.impact}</dd>
      </dl>
    </div>
  );
}

export function StoryPanel({
  acts,
  snapshot,
  scenario,
  overview,
}: {
  acts: Act[];
  snapshot: EngineSnapshot;
  scenario: Scenario;
  overview: MissionOverview | null;
}) {
  const nowS = snapshot.simTimeMs / 1000;
  const live = acts.filter((act) => nowS >= act.startS && nowS <= act.endS + ACT_LINGER_S);
  const next = acts.find((act) => act.startS > nowS);
  return (
    <section className={`pitch-card story ${live.length > 0 ? 'alert' : ''}`} aria-live="polite">
      {live.length === 0 ? (
        <>
          <div className="pitch-kicker">T+{nowS.toFixed(0)} s · nominal operations</div>
          <div className="story-title">Every packet crosses real orbits, encrypted end to end</div>
          <p>
            Telemetry from Australia, South America, the Atlantic and the Arctic reaches Darmstadt through the satellite mesh, while a real Copernicus file
            travels to Australia and is verified byte for byte.
          </p>
        </>
      ) : (
        // At most the two newest overlapping acts, so the column never overflows.
        live.slice(-2).map((act) => <ActCard key={act.id} act={act} snapshot={snapshot} scenario={scenario} overview={overview} />)
      )}
      {next ? (
        <div className="story-next">
          Next: {ACT_ICON[next.kind]} {next.title} <span className="mono">in {Math.max(0, next.startS - nowS).toFixed(0)} s</span>
        </div>
      ) : null}
    </section>
  );
}

/** The newest engine log entries, without per-second weather lines and key-establishment chatter. */
export function EventFeed({ snapshot }: { snapshot: EngineSnapshot }) {
  const entries = snapshot.log
    .filter((entry) => entry.category !== 'environment' && entry.category !== 'engine' && !/key-establishment/.test(entry.message))
    .slice(-FEED_LENGTH)
    .reverse();
  return (
    <section className="pitch-card feed" aria-label="Live event feed">
      <div className="pitch-kicker">Live engine events</div>
      <ul>
        {entries.map((entry, index) => (
          <li key={`${entry.simTimeMs}-${index}`} className={entry.category}>
            <span className="mono feed-time">{(entry.simTimeMs / 1000).toFixed(1)}</span>
            <span aria-hidden="true">{LOG_ICON[entry.category] ?? '·'}</span>
            <span className="feed-text">{entry.message}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

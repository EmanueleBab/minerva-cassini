// Story timeline under the globe: one bar per act, coloured by kind, with the playback cursor. Clicking
// an act jumps the engine there (pitch commands in PitchPanels).

import type { EngineSnapshot } from '../../../shared/domain.ts';
import { ACT_ICON, type Act } from '../../views/pitchStory.ts';

/** Acts are staggered over this many rows so overlapping bars stay readable. */
const ROWS = 4;
const ROW_HEIGHT_PX = 19;
/** Minimum bar width (% of the run) so instantaneous acts stay clickable. */
const MIN_WIDTH_PERCENT = 1.6;

export function Timeline({ acts, snapshot, timeMs, onSeekAct }: { acts: Act[]; snapshot: EngineSnapshot; timeMs: number; onSeekAct: (act: Act) => void }) {
  const durationS = snapshot.durationMs / 1000;
  const nowS = timeMs / 1000;
  const percent = (seconds: number) => (seconds / durationS) * 100;
  return (
    <section className="pitch-timeline" aria-label="Story timeline">
      <div className="timeline-track">
        {acts.map((act, index) => {
          const state = nowS >= act.startS && nowS <= act.endS ? 'active' : nowS > act.endS ? 'past' : '';
          return (
            <button
              key={act.id}
              className={`timeline-act ${act.kind} ${state}`}
              style={{
                left: `${percent(act.startS)}%`,
                width: `${Math.max(MIN_WIDTH_PERCENT, percent(act.endS - act.startS))}%`,
                top: `${(index % ROWS) * ROW_HEIGHT_PX}px`,
              }}
              title={`${act.title} (T+${act.startS}–${act.endS} s) — click to jump`}
              onClick={() => onSeekAct(act)}
            >
              {ACT_ICON[act.kind]} {act.title}
            </button>
          );
        })}
        <div className="timeline-cursor" style={{ left: `${Math.min(100, percent(nowS))}%` }} />
      </div>
      <div className="timeline-axis mono">
        <span>T+0</span>
        <span>T+{durationS / 2} s</span>
        <span>T+{durationS} s</span>
      </div>
    </section>
  );
}

// "Data & APIs" tab: every external data source and runtime API, what it is used for, and what it is
// driving at this instant (computed in pitchStory.liveSources). A pulsing dot marks sources that are
// actively changing the simulation right now.

import type { EngineSnapshot, Scenario } from '../../../shared/domain.ts';
import type { MissionOverview } from '../../../shared/overview.ts';
import type { DatasetDescriptor } from '../../api.ts';
import { liveSources } from '../../views/pitchStory.ts';

export function SourcesPanel({
  snapshot,
  scenario,
  overview,
  descriptors,
}: {
  snapshot: EngineSnapshot;
  scenario: Scenario;
  overview: MissionOverview | null;
  descriptors: DatasetDescriptor[];
}) {
  const sources = liveSources(snapshot, scenario, overview, descriptors);
  return (
    <section className="pitch-card sources" aria-label="Data sources and APIs in use">
      <div className="pitch-kicker">Data sources & APIs driving the simulation right now</div>
      <ul>
        {sources.map((source) => (
          <li key={source.id} className={source.active ? 'active' : ''}>
            <span className="source-pulse" aria-hidden="true" />
            <div>
              <div className="source-name">
                {source.name} <span className="source-provider">· {source.provider}</span>
              </div>
              <div className="source-use">{source.usedFor}</div>
              <div className="source-now mono">▸ {source.now}</div>
            </div>
            <span className="source-status mono">{source.status}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

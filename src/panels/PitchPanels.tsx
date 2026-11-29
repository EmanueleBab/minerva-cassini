// Overlays of the pitch view, laid out over the globe:
//
//   top     PitchHeader    brand, headline figures, playback controls
//   left    StoryPanel     act narrative (attack → detection → response → impact) + next act
//           EventFeed      live engine log
//           ServicePicker  service colours and which one the camera follows
//   right   tabs           Packet X-ray · Data & APIs · Live charts
//   bottom  Timeline       clickable acts with the playback cursor
//   over    IntroCard / FinaleCard before and after the run
//
// The components live in ./pitch/; this file wires them to the engine (playback commands) and owns the
// small amount of view state (selected tab, dataset descriptors).

import { useEffect, useMemo, useState } from 'react';
import type { EngineSnapshot, Scenario } from '../../shared/domain.ts';
import type { MissionOverview } from '../../shared/overview.ts';
import { api, type DatasetDescriptor } from '../api.ts';
import { errorMessage } from '../format.ts';
import type { Replay } from '../views/pitchShared.ts';
import { buildActs, type Act } from '../views/pitchStory.ts';
import { DelayChart, TrafficChart } from './charts.tsx';
import { TimingChart } from './OverviewView.tsx';
import { FinaleCard, IntroCard } from './pitch/Overlays.tsx';
import { PacketXray } from './pitch/PacketXray.tsx';
import { PitchHeader } from './pitch/PitchHeader.tsx';
import { ServicePicker } from './pitch/ServicePicker.tsx';
import { SourcesPanel } from './pitch/SourcesPanel.tsx';
import { EventFeed, StoryPanel } from './pitch/StoryPanel.tsx';
import { Timeline } from './pitch/Timeline.tsx';

/** Playback speed of the pitch run (10 simulated minutes in about 100 s). */
const PITCH_SPEED = 6;
/** Overlay refresh rate between snapshots (packet replay, clock), in ms. */
const OVERLAY_TICK_MS = 120;
/** Seeking to an act starts this many seconds before it, so the audience sees it begin. */
const SEEK_LEAD_S = 2;

const TABS = [
  ['xray', 'Packet X-ray'],
  ['sources', 'Data & APIs'],
  ['charts', 'Live charts'],
] as const;
type Tab = (typeof TABS)[number][0];

/** Re-renders the overlays at a fixed rate so replayed packets and the clock move between snapshots. */
function useTicker(ms: number): void {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((value) => value + 1), ms);
    return () => clearInterval(timer);
  }, [ms]);
}

export function PitchPanels(props: {
  snapshot: EngineSnapshot;
  scenario: Scenario;
  overview: MissionOverview | null;
  displayTime: () => number;
  replay: Replay;
  followService: string | null;
  onFollowService: (serviceId: string | null) => void;
  autoRotate: boolean;
  onAutoRotate: (value: boolean) => void;
  followCamera: boolean;
  onFollowCamera: (value: boolean) => void;
  onFullscreen: () => void;
  onFocusSite: (siteId: string) => void;
  onAssess: () => void;
  onError: (message: string) => void;
}) {
  const { snapshot, scenario, overview, replay, followService, onError } = props;
  useTicker(OVERLAY_TICK_MS);
  const [tab, setTab] = useState<Tab>('xray');
  const [descriptors, setDescriptors] = useState<DatasetDescriptor[]>([]);
  useEffect(() => {
    api.datasets().then(
      (result) => setDescriptors(result.descriptors),
      () => undefined, // the sources tab then shows "—" for import status
    );
  }, []);
  const acts = useMemo(() => buildActs(scenario), [scenario]);
  const timeMs = props.displayTime();
  const message = replay.followed(snapshot, followService);

  // Playback commands: the engine is the only clock; these only ask the server to move it.
  const run = (operation: Promise<unknown>) => void operation.catch((error: unknown) => onError(errorMessage(error)));
  const playPitch = async () => {
    await api.control('reset');
    await api.control('speed', { speed: PITCH_SPEED });
    await api.control('run');
  };
  const seekAct = async (target: Act) => {
    // The engine only runs forwards: jumping back means a reset first.
    if (target.startS * 1000 < snapshot.simTimeMs) await api.control('reset');
    await api.control('seek', { simTimeS: Math.max(0, target.startS - SEEK_LEAD_S) });
    if (target.siteId) props.onFocusSite(target.siteId);
  };

  return (
    <>
      <PitchHeader
        snapshot={snapshot}
        scenario={scenario}
        overview={overview}
        tracedPackets={replay.active(snapshot).length}
        timeMs={timeMs}
        followCamera={props.followCamera}
        autoRotate={props.autoRotate}
        onPlayPitch={() => run(playPitch())}
        onTogglePlay={() => run(api.control(snapshot.running ? 'pause' : 'run'))}
        onSpeed={(speed) => run(api.control('speed', { speed }))}
        onFollowCamera={props.onFollowCamera}
        onAutoRotate={props.onAutoRotate}
        onFullscreen={props.onFullscreen}
      />

      <div className="pitch-left">
        <StoryPanel acts={acts} snapshot={snapshot} scenario={scenario} overview={overview} />
        <EventFeed snapshot={snapshot} />
        <ServicePicker scenario={scenario} overview={overview} followService={followService} onFollowService={props.onFollowService} />
      </div>

      <div className="pitch-right">
        <div className="pitch-tabs" role="tablist">
          {TABS.map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
        {tab === 'xray' ? (
          message ? (
            <PacketXray message={message} scenario={scenario} progress={replay.progressOf(message.id)} />
          ) : (
            <section className="pitch-card">Press ▶ Play pitch to start the traffic.</section>
          )
        ) : null}
        {tab === 'sources' ? <SourcesPanel snapshot={snapshot} scenario={scenario} overview={overview} descriptors={descriptors} /> : null}
        {tab === 'charts' && overview ? (
          <div className="pitch-charts">
            <TrafficChart traffic={overview.traffic} incidents={overview.incidents} durationS={overview.durationS} />
            <DelayChart traffic={overview.traffic} incidents={overview.incidents} durationS={overview.durationS} />
            {overview.timing[0] ? <TimingChart timing={overview.timing[0]} durationS={overview.durationS} nowS={overview.simTimeS} /> : null}
          </div>
        ) : null}
      </div>

      <Timeline acts={acts} snapshot={snapshot} timeMs={timeMs} onSeekAct={(target) => run(seekAct(target))} />
      <div className="pitch-attribution">
        Sites: public coordinates of ESA ESTRACK stations, ESOC, DLR GSOC, Telespazio Fucino, KSAT SvalSat · orbits: CelesTrak GP (OneWeb) + GSC Galileo almanac
        · weather: Copernicus ERA5 · files: Copernicus Data Space Ecosystem
      </div>
      {snapshot.simTimeMs === 0 && !snapshot.running ? <IntroCard acts={acts} scenario={scenario} onPlay={() => run(playPitch())} /> : null}
      {snapshot.simTimeMs >= snapshot.durationMs ? (
        <FinaleCard overview={overview} snapshot={snapshot} onReplay={() => run(playPitch())} onAssess={props.onAssess} />
      ) : null}
    </>
  );
}

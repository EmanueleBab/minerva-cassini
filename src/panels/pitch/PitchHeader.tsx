// Top bar of the pitch: brand, headline figures and playback controls.

import type { EngineSnapshot, Scenario } from '../../../shared/domain.ts';
import type { MissionOverview } from '../../../shared/overview.ts';
import wordmark from '../../assets/minerva-wordmark-480.png';
import { verifiedFileCount } from '../../views/pitchShared.ts';

const SPEEDS = [1, 2, 4, 6, 10, 20];

export function PitchHeader(props: {
  snapshot: EngineSnapshot;
  scenario: Scenario;
  overview: MissionOverview | null;
  tracedPackets: number;
  timeMs: number;
  followCamera: boolean;
  autoRotate: boolean;
  onPlayPitch: () => void;
  onTogglePlay: () => void;
  onSpeed: (speed: number) => void;
  onFollowCamera: (value: boolean) => void;
  onAutoRotate: (value: boolean) => void;
  onFullscreen: () => void;
}) {
  const { snapshot, scenario, overview } = props;
  const figures: Array<[number, string, string?]> = [
    [scenario.groundNodes.length, 'ground sites'],
    [scenario.satellites.filter((satellite) => satellite.provenance === 'Official').length, 'satellites'],
    [props.tracedPackets, 'packets traced live'],
    [overview?.messages.accepted ?? 0, 'delivered'],
    [overview?.fixtures.rejected ?? 0, 'forgeries blocked', 'kpi-attack'],
    [snapshot.activeIncidents.filter((incident) => incident.kind.type !== 'protectedMessageFixture').length, 'attacks in progress'],
    [verifiedFileCount(snapshot), 'Copernicus files verified'],
  ];
  return (
    <header className="pitch-top">
      <div className="pitch-brand">
        <img className="pitch-logo-img" src={wordmark} alt="MINERVA" />
        <span className="pitch-sub">Live world-scale resilience simulation</span>
      </div>
      <div className="pitch-kpis">
        {figures.map(([value, label, className]) => (
          <div key={label} className={className}>
            <b>{value.toLocaleString('en')}</b>
            <span>{label}</span>
          </div>
        ))}
      </div>
      <div className="pitch-controls">
        <button className="btn primary" onClick={props.onPlayPitch}>
          ▶ Play pitch
        </button>
        <button className="btn" onClick={props.onTogglePlay} aria-label={snapshot.running ? 'Pause' : 'Run'}>
          {snapshot.running ? '❚❚' : '▶'}
        </button>
        <select value={snapshot.speed} onChange={(event) => props.onSpeed(Number(event.target.value))} aria-label="Playback speed">
          {SPEEDS.map((speed) => (
            <option key={speed} value={speed}>
              {speed}×
            </option>
          ))}
        </select>
        <label className="pitch-toggle">
          <input type="checkbox" checked={props.followCamera} onChange={(event) => props.onFollowCamera(event.target.checked)} /> follow packet
        </label>
        <label className="pitch-toggle">
          <input type="checkbox" checked={props.autoRotate} onChange={(event) => props.onAutoRotate(event.target.checked)} /> rotate
        </label>
        <button className="btn" onClick={props.onFullscreen} aria-label="Full screen">
          ⛶
        </button>
        <span className="pitch-clock mono">T+{(props.timeMs / 1000).toFixed(1)} s</span>
      </div>
    </header>
  );
}

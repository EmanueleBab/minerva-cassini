// Pitch mode: the world-scale scenario on a cinematic CesiumJS globe.
//
// Everything drawn is engine state streamed over /api/events: real satellite positions (SGP4 on
// CelesTrak GP), real site locations, the links the engine evaluated and the exact hops of every
// protected message. Two clocks drive the view:
//   - per snapshot (1–5 Hz): the static layers are rebuilt (pitchGlobe.ts);
//   - per animation frame: packets are replayed in slow motion along their hops (pitchShared.ts), and
//     the camera follows the newest packet or flies to the site of each new act (pitchStory.ts).
// The overlays (story, X-ray, data sources, charts, timeline) are in panels/PitchPanels.tsx.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EngineSnapshot, Scenario } from '../../shared/domain.ts';
import type { MissionOverview } from '../../shared/overview.ts';
import { api } from '../api.ts';
import wordmark from '../assets/minerva-wordmark-480.png';
import { errorMessage } from '../format.ts';
import { PitchPanels } from '../panels/PitchPanels.tsx';
import { loadCesium, webglAvailable } from './OrbitalView.tsx';
import {
  createGlobe,
  drawLinks,
  drawMovers,
  drawRoutes,
  drawSatellites,
  drawStations,
  drawWeather,
  positionsOf,
  shownMessages,
  type Globe,
} from './pitchGlobe.ts';
import { createReplay, type Replay } from './pitchShared.ts';
import { buildActs } from './pitchStory.ts';

/** Overview payload refresh interval, in simulated milliseconds. */
const OVERVIEW_REFRESH_SIM_MS = 3000;
/** How long packet-follow flights pause after the camera flew to an act's site. */
const ACT_FOCUS_HOLD_MS = 7000;

/** Display clock: the last engine time, advanced by wall time × speed while running (capped at 1.5 s). */
function useDisplayClock(snapshot: EngineSnapshot): () => number {
  const anchor = useRef({ simMs: snapshot.simTimeMs, wallMs: 0, running: false, speed: snapshot.speed });
  useEffect(() => {
    anchor.current = { simMs: snapshot.simTimeMs, wallMs: performance.now(), running: snapshot.running, speed: snapshot.speed };
  }, [snapshot.simTimeMs, snapshot.running, snapshot.speed]);
  return () => {
    const { simMs, wallMs, running, speed } = anchor.current;
    return running ? simMs + Math.min(1500, performance.now() - wallMs) * speed : simMs;
  };
}

/** The same /api/overview payload as the Overview dashboard, refreshed as simulated time advances. */
function useOverview(simTimeMs: number, presetId: string): MissionOverview | null {
  const [overview, setOverview] = useState<MissionOverview | null>(null);
  const refreshKey = Math.floor(simTimeMs / OVERVIEW_REFRESH_SIM_MS);
  useEffect(() => {
    let cancelled = false;
    api.overview().then(
      (result) => !cancelled && setOverview(result),
      () => undefined, // a missed refresh is retried at the next key
    );
    return () => {
      cancelled = true;
    };
  }, [refreshKey, presetId]);
  return overview;
}

export function PitchView({
  snapshot,
  scenario,
  presetId,
  onAssess,
  onError,
}: {
  snapshot: EngineSnapshot;
  scenario: Scenario;
  presetId: string;
  onAssess: () => void;
  onError: (message: string) => void;
}) {
  const container = useRef<HTMLDivElement | null>(null);
  const credits = useRef<HTMLDivElement | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  const globe = useRef<Globe | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>(() => (webglAvailable() ? 'loading' : 'unavailable'));
  const [followService, setFollowService] = useState<string | null>(null);
  const [autoRotate, setAutoRotate] = useState(true);
  const [followCamera, setFollowCamera] = useState(true);
  const overview = useOverview(snapshot.simTimeMs, presetId);
  const displayTime = useDisplayClock(snapshot);
  const [replay] = useState<Replay>(() => createReplay());
  useEffect(() => replay.observe(snapshot), [replay, snapshot]);

  // Mount-only: the Cesium widget lives as long as the view.
  useEffect(() => {
    if (!container.current || !credits.current || status === 'unavailable') return;
    let disposed = false;
    const element = container.current;
    const creditContainer = credits.current;
    loadCesium()
      .then((cesium) => {
        if (disposed) return;
        globe.current = createGlobe(cesium, element, creditContainer);
        setStatus('ready');
      })
      .catch((reason: unknown) => {
        if (disposed) return;
        onError(errorMessage(reason));
        setStatus('unavailable');
      });
    return () => {
      disposed = true;
      globe.current?.widget.destroy();
      globe.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Static layers, rebuilt per snapshot. The widget clock follows simulated UTC so the day/night
  // terminator is the real one at that instant.
  useEffect(() => {
    const current = globe.current;
    if (status !== 'ready' || !current) return;
    const { cesium, widget } = current;
    widget.clock.currentTime = cesium.JulianDate.fromDate(new Date(Date.parse(scenario.epochIso) + snapshot.simTimeMs));
    for (const layer of [current.satellites, current.stations, current.mesh, current.routes, current.labels]) layer.removeAll();
    const positions = positionsOf(cesium, scenario, snapshot);
    const { shown, followed } = shownMessages(replay, snapshot, followService);
    drawSatellites(current, scenario, snapshot, positions);
    drawLinks(current, snapshot, positions);
    drawRoutes(current, scenario, replay, shown, followed, positions);
    drawWeather(current, scenario, snapshot, positions);
    drawStations(current, scenario, snapshot, positions);
    widget.scene.requestRender();
  }, [status, snapshot, scenario, followService, replay]);

  // Camera on acts: when an act starts, fly to its site (and hold packet-follow flights for a while).
  const acts = useMemo(() => buildActs(scenario), [scenario]);
  const seenActs = useRef(new Set<string>());
  const holdFollowUntil = useRef(0);
  const focusSite = useCallback(
    (siteId: string) => {
      const current = globe.current;
      const node = scenario.groundNodes.find((candidate) => candidate.id === siteId);
      if (!current || !node) return;
      holdFollowUntil.current = performance.now() + ACT_FOCUS_HOLD_MS;
      current.widget.camera.flyTo({
        // A little south of the site so its label and rain ring sit in the middle of the view.
        destination: current.cesium.Cartesian3.fromDegrees(node.position.longitudeDeg, node.position.latitudeDeg - 8, 7_500_000),
        duration: 2.2,
      });
    },
    [scenario],
  );
  useEffect(() => {
    const nowS = snapshot.simTimeMs / 1000;
    if (nowS < 0.5) seenActs.current.clear(); // a reset replays the story
    for (const act of acts) {
      if (nowS >= act.startS && nowS <= act.endS && !seenActs.current.has(act.id)) {
        seenActs.current.add(act.id);
        if (act.siteId && followCamera) focusSite(act.siteId);
      }
    }
  }, [snapshot.simTimeMs, acts, followCamera, focusSite]);

  // Animation loop: packets glide along their hops; the camera follows each new packet, or rotates slowly.
  const lastFlight = useRef<string | null>(null);
  useEffect(() => {
    if (status !== 'ready') return;
    let frame = 0;
    const tick = () => {
      const current = globe.current;
      if (current) {
        const { cesium, widget } = current;
        current.movers.removeAll();
        const positions = positionsOf(cesium, scenario, snapshot);
        const { shown, followed } = shownMessages(replay, snapshot, followService);
        const followedAt = drawMovers(current, scenario, replay, shown, followed, positions);
        const newPacket = followed && lastFlight.current !== followed.id;
        if (followedAt && newPacket && followCamera && performance.now() > holdFollowUntil.current) {
          lastFlight.current = followed.id;
          const carto = cesium.Cartographic.fromCartesian(followedAt);
          widget.camera.flyTo({ destination: cesium.Cartesian3.fromRadians(carto.longitude, carto.latitude * 0.6, 14_000_000), duration: 2.5 });
        }
        if (autoRotate && !followCamera) widget.camera.rotate(cesium.Cartesian3.UNIT_Z, -0.0006);
        widget.scene.requestRender();
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [status, snapshot, scenario, followService, autoRotate, followCamera, replay]);

  if (presetId !== 'world') {
    return (
      <div className="pitch pitch-splash">
        <div className="pitch-splash-card">
          <img className="pitch-overlay-logo" src={wordmark} alt="MINERVA" />
          <div className="pitch-kicker">Pitch mode</div>
          <h1>Global Space Ground Segment</h1>
          <p>
            11 real ground-segment sites on four continents, 648 real OneWeb satellites (CelesTrak orbits, SGP4) and the real Galileo constellation, joined into
            one secure network — attacked live while every packet is traced.
          </p>
          <button className="btn primary pitch-cta" onClick={() => api.preset('world').catch((error: unknown) => onError(errorMessage(error)))}>
            Load the world scenario
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="pitch" ref={root}>
      <div className="pitch-stage">
        {status === 'unavailable' ? <div className="pitch-nogl">WebGL is unavailable in this browser: the globe cannot be drawn.</div> : null}
        <div ref={container} className="pitch-globe" role="region" aria-label="World-scale simulation globe" />
        <div ref={credits} className="cesium-credits" />
        <PitchPanels
          snapshot={snapshot}
          scenario={scenario}
          overview={overview}
          displayTime={displayTime}
          replay={replay}
          followService={followService}
          onFollowService={setFollowService}
          autoRotate={autoRotate}
          onAutoRotate={setAutoRotate}
          followCamera={followCamera}
          onFollowCamera={setFollowCamera}
          onFullscreen={() => void root.current?.requestFullscreen?.()}
          onFocusSite={focusSite}
          onAssess={onAssess}
          onError={onError}
        />
      </div>
    </div>
  );
}

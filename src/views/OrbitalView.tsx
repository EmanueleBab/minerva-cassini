// Interactive 3-D Earth with CesiumJS, loaded lazily (separate chunk) the first
// time the Orbital view opens. Fully offline: imagery is the NaturalEarthII set
// bundled with Cesium (served from /cesium/Assets), terrain is the WGS84
// ellipsoid, and Cesium ion is never contacted (no access token).
// Every position comes from the engine: satellites use the snapshot's ECEF
// coordinates (Cesium's fixed frame), orbit tracks come from /api/orbit/:id.
// Falls back to the canvas renderer when WebGL is unavailable.

import type * as CesiumNamespace from 'cesium';
import { useEffect, useRef, useState } from 'react';
import type { EngineSnapshot, MessageRecord, Scenario } from '../../shared/domain.ts';
import { api } from '../api.ts';
import { OrbitalCanvasView } from './OrbitalCanvasView.tsx';
import { circleRing, currentHop, linkColourHex, nodeThreatTags, selectedRouteLinkIds, type Selection } from './shared.ts';
import { errorMessage } from '../format.ts';

type CesiumModule = typeof CesiumNamespace;

interface Props {
  snapshot: EngineSnapshot;
  scenario: Scenario;
  selection: Selection;
  selectedMessage: MessageRecord | null;
  showNavigation: boolean;
  onSelect: (selection: Selection) => void;
}

interface Globe {
  cesium: CesiumModule;
  widget: InstanceType<CesiumModule['CesiumWidget']>;
  points: InstanceType<CesiumModule['PointPrimitiveCollection']>;
  lines: InstanceType<CesiumModule['PolylineCollection']>;
  labels: InstanceType<CesiumModule['LabelCollection']>;
}

let cesiumPromise: Promise<CesiumModule> | null = null;
export function loadCesium(): Promise<CesiumModule> {
  if (!cesiumPromise) {
    (window as unknown as { CESIUM_BASE_URL: string }).CESIUM_BASE_URL = '/cesium/';
    if (!document.querySelector('link[data-cesium]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = '/cesium/Widgets/widgets.css';
      link.dataset['cesium'] = 'true';
      document.head.append(link);
    }
    cesiumPromise = import('cesium');
  }
  return cesiumPromise;
}

export function webglAvailable(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

export function OrbitalView(props: Props) {
  const { snapshot, scenario, selection, selectedMessage, showNavigation, onSelect } = props;
  const container = useRef<HTMLDivElement | null>(null);
  const credits = useRef<HTMLDivElement | null>(null);
  const globe = useRef<Globe | null>(null);
  const onSelectRef = useRef(onSelect);
  const [status, setStatus] = useState<'loading' | 'ready' | 'fallback'>(() => (webglAvailable() ? 'loading' : 'fallback'));
  const [error, setError] = useState<string | null>(null);
  const [fetchedTrack, setTrack] = useState<{ id: string; points: Array<[number, number, number]> } | null>(null);
  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  // Mount-only: the widget lives as long as the view (status changes must not tear it down).
  useEffect(() => {
    if (!container.current || !credits.current) return;
    let disposed = false;
    const element = container.current;
    const creditContainer = credits.current;
    loadCesium()
      .then((cesium) => {
        if (disposed) return;
        const widget = new cesium.CesiumWidget(element, {
          baseLayer: cesium.ImageryLayer.fromProviderAsync(
            cesium.TileMapServiceImageryProvider.fromUrl(cesium.buildModuleUrl('Assets/Textures/NaturalEarthII')),
          ),
          terrainProvider: new cesium.EllipsoidTerrainProvider(),
          creditContainer,
          requestRenderMode: true,
          maximumRenderTimeChange: Number.POSITIVE_INFINITY,
        });
        widget.scene.globe.enableLighting = false;
        widget.camera.setView({ destination: cesium.Cartesian3.fromDegrees(9.5, 36, 12_000_000) });
        const points = widget.scene.primitives.add(new cesium.PointPrimitiveCollection()) as Globe['points'];
        const lines = widget.scene.primitives.add(new cesium.PolylineCollection()) as Globe['lines'];
        const labels = widget.scene.primitives.add(new cesium.LabelCollection()) as Globe['labels'];
        const handler = new cesium.ScreenSpaceEventHandler(widget.scene.canvas);
        handler.setInputAction((click: { position: InstanceType<CesiumModule['Cartesian2']> }) => {
          const picked = widget.scene.pick(click.position) as { id?: unknown } | undefined;
          const id = picked?.id as Selection | undefined;
          if (id && typeof id === 'object' && 'kind' in id) onSelectRef.current(id);
        }, cesium.ScreenSpaceEventType.LEFT_CLICK);
        globe.current = { cesium, widget, points, lines, labels };
        setStatus('ready');
      })
      .catch((reason: unknown) => {
        if (disposed) return;
        setError(errorMessage(reason));
        setStatus('fallback');
      });
    return () => {
      disposed = true;
      globe.current?.widget.destroy();
      globe.current = null;
    };
  }, []);

  const selectedSatelliteId = selection?.kind === 'satellite' ? selection.id : null;
  const trackMinute = Math.floor(snapshot.simTimeMs / 60_000);
  const track = fetchedTrack && fetchedTrack.id === selectedSatelliteId ? fetchedTrack : null;
  useEffect(() => {
    if (!selectedSatelliteId) return;
    let cancelled = false;
    api.orbit(selectedSatelliteId).then(
      (result) => !cancelled && setTrack({ id: result.satelliteId, points: result.trackEcefM }),
      () => setTrack(null),
    );
    return () => {
      cancelled = true;
    };
  }, [selectedSatelliteId, trackMinute]);

  useEffect(() => {
    const current = globe.current;
    if (status !== 'ready' || !current) return;
    const { cesium, widget, points, lines, labels } = current;
    const cartesian = ([x, y, z]: readonly [number, number, number]) => new cesium.Cartesian3(x, y, z);
    points.removeAll();
    lines.removeAll();
    labels.removeAll();

    const positions = new Map<string, InstanceType<CesiumModule['Cartesian3']>>();
    for (const node of scenario.groundNodes)
      positions.set(node.id, cesium.Cartesian3.fromDegrees(node.position.longitudeDeg, node.position.latitudeDeg, node.position.altitudeM));
    for (const satellite of snapshot.satellites) positions.set(satellite.id, cartesian(satellite.ecefM));
    const roles = new Map(scenario.satellites.map((satellite) => [satellite.id, satellite.role]));
    const enabled = new Map(scenario.satellites.map((satellite) => [satellite.id, satellite.enabled]));

    if (track && track.points.length > 1) {
      lines.add({
        positions: track.points.map(cartesian),
        width: 1.5,
        material: cesium.Material.fromType('Color', { color: cesium.Color.fromCssColorString('#5aa9e6').withAlpha(0.7) }),
      });
    }
    const routeLinks = selectedRouteLinkIds(selectedMessage);
    for (const link of snapshot.links) {
      if (link.kind === 'terrestrial' || !(link.active || routeLinks.has(link.id))) continue;
      const a = positions.get(link.nodeAId);
      const b = positions.get(link.nodeBId);
      if (!a || !b) continue;
      const route = routeLinks.has(link.id);
      lines.add({
        id: { kind: 'link', id: link.id },
        positions: [a, b],
        width: route ? 3 : 1.2,
        material: cesium.Material.fromType('Color', { color: cesium.Color.fromCssColorString(route ? '#ffd84d' : linkColourHex(link)).withAlpha(0.9) }),
      });
    }
    for (const satellite of snapshot.satellites) {
      const role = roles.get(satellite.id);
      if (role === 'navigation' && !showNavigation) continue;
      const position = positions.get(satellite.id);
      if (!position) continue;
      const selected = selectedSatelliteId === satellite.id;
      const colour = enabled.get(satellite.id) === false ? '#e06b5f' : role === 'navigation' ? '#9b8fd0' : selected ? '#e6b450' : '#d0d6dc';
      points.add({
        id: { kind: 'satellite', id: satellite.id },
        position,
        pixelSize: selected ? 9 : role === 'navigation' ? 5 : 4,
        color: cesium.Color.fromCssColorString(colour),
      });
      if (selected)
        labels.add({ position, text: satellite.id, font: '12px monospace', fillColor: cesium.Color.WHITE, pixelOffset: new cesium.Cartesian2(8, -8) });
    }
    for (const node of scenario.groundNodes) {
      const position = positions.get(node.id);
      if (!position) continue;
      const down = node.enabled && !snapshot.operationalNodeIds.includes(node.id);
      const tags = nodeThreatTags(node.id, snapshot.activeIncidents, scenario);
      points.add({
        id: { kind: 'node', id: node.id },
        position,
        pixelSize: down || tags.length > 0 ? 11 : 8,
        color: cesium.Color.fromCssColorString(!node.enabled || down ? '#e06b5f' : tags.length > 0 ? '#f2a35a' : '#e3e7eb'),
        outlineColor: cesium.Color.BLACK,
        outlineWidth: 1,
      });
      labels.add({
        position,
        text: tags.length > 0 ? `${node.id} ⚠ ${tags.join(' · ')}` : node.id,
        font: '11px monospace',
        fillColor: cesium.Color.fromCssColorString(tags.length > 0 || down ? '#ffb4aa' : '#c9d0d7'),
        pixelOffset: new cesium.Cartesian2(8, 4),
      });
    }
    for (const incident of snapshot.activeIncidents) {
      if (incident.kind.type !== 'gnssJamming') continue;
      const ring = circleRing(incident.kind.latitudeDeg, incident.kind.longitudeDeg, incident.kind.radiusKm).map(([longitude, latitude]) =>
        cesium.Cartesian3.fromDegrees(longitude, latitude, 2000),
      );
      lines.add({ positions: ring, width: 3, material: cesium.Material.fromType('Color', { color: cesium.Color.fromCssColorString('#e06b5f') }) });
    }
    const moving = currentHop(selectedMessage, snapshot.simTimeMs);
    if (moving) {
      const a = positions.get(moving.hop.fromId);
      const b = positions.get(moving.hop.toId);
      // The signal travels the straight line between the two antennas, so linear ECEF interpolation is exact.
      if (a && b)
        points.add({
          position: cesium.Cartesian3.lerp(a, b, moving.fraction, new cesium.Cartesian3()),
          pixelSize: 10,
          color: cesium.Color.fromCssColorString('#ffd84d'),
          outlineColor: cesium.Color.BLACK,
          outlineWidth: 1,
        });
    }
    widget.scene.requestRender();
  }, [status, snapshot, scenario, selectedSatelliteId, selectedMessage, showNavigation, track]);

  if (status === 'fallback') {
    return (
      <div className="view-canvas" style={{ display: 'flex', flexDirection: 'column' }}>
        <OrbitalCanvasView {...props} />
        {error ? (
          <div className="view-notice" style={{ top: 8, bottom: 'auto', pointerEvents: 'none' }}>
            CesiumJS failed to start: {error}
          </div>
        ) : null}
      </div>
    );
  }
  return (
    <div className="view-canvas">
      <div ref={container} className="cesium-container" role="region" aria-label="Orbital view" />
      <div ref={credits} className="cesium-credits" />
      <div className="view-notice">
        {status === 'loading'
          ? 'Loading CesiumJS…'
          : `CesiumJS globe (offline NaturalEarthII imagery, WGS84 ellipsoid). Positions are engine ECEF at T+${(snapshot.simTimeMs / 1000).toFixed(1)} s. Selected satellite shows its Earth-fixed track for one period.`}
      </div>
    </div>
  );
}

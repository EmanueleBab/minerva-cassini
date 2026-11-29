// Fallback 3-D view used only when WebGL (and therefore CesiumJS) is unavailable:
// orthographic Earth drawn with d3-geo on a canvas. Satellite markers use the engine's propagated geodetic
// positions; altitude is represented by radial scaling, which is exact for an
// orthographic projection of a sphere.

import { geoGraticule10, geoOrthographic, geoPath, geoRotation } from 'd3-geo';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { EngineSnapshot, MessageRecord, Scenario } from '../../shared/domain.ts';
import { api } from '../api.ts';
import { currentHop, linkColourHex, selectedRouteLinkIds, type Selection } from './shared.ts';

interface Props {
  snapshot: EngineSnapshot;
  scenario: Scenario;
  selection: Selection;
  selectedMessage: MessageRecord | null;
  showNavigation: boolean;
  onSelect: (selection: Selection) => void;
}

const EARTH_RADIUS_M = 6_371_008.8;

interface ScreenPoint {
  x: number;
  y: number;
  hidden: boolean;
}

export function OrbitalCanvasView({ snapshot, scenario, selection, selectedMessage, showNavigation, onSelect }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rotation, setRotation] = useState<[number, number]>([-7.69, -35]);
  const [zoom, setZoom] = useState(0.34);
  const [fetchedTrack, setTrack] = useState<{ id: string; points: Array<[number, number, number]> } | null>(null);
  const drag = useRef<{ x: number; y: number; rotation: [number, number] } | null>(null);
  const hitTargets = useRef<Array<{ x: number; y: number; selection: Selection }>>([]);

  const selectedSatelliteId = selection?.kind === 'satellite' ? selection.id : null;
  const trackMinute = Math.floor(snapshot.simTimeMs / 60_000);
  const track = fetchedTrack && fetchedTrack.id === selectedSatelliteId ? fetchedTrack : null;
  useEffect(() => {
    if (!selectedSatelliteId) return;
    let cancelled = false;
    api.orbit(selectedSatelliteId).then(
      (result) => {
        if (!cancelled) setTrack({ id: result.satelliteId, points: result.trackEcefM });
      },
      () => setTrack(null),
    );
    return () => {
      cancelled = true;
    };
  }, [selectedSatelliteId, trackMinute]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ratio = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);

    const scale = Math.min(width, height) * zoom;
    const projection = geoOrthographic()
      .scale(scale)
      .translate([width / 2, height / 2])
      .rotate([rotation[0], rotation[1]])
      .clipAngle(90);
    const rotate = geoRotation([rotation[0], rotation[1]]);
    const path = geoPath(projection, context);

    const project = (longitudeDeg: number, latitudeDeg: number, radiusRatio: number): ScreenPoint => {
      const [lambda, phi] = rotate([longitudeDeg, latitudeDeg]).map((value) => (value * Math.PI) / 180) as [number, number];
      const depth = Math.cos(phi) * Math.cos(lambda);
      const x = width / 2 + scale * radiusRatio * Math.cos(phi) * Math.sin(lambda);
      const y = height / 2 - scale * radiusRatio * Math.sin(phi);
      const insideDisc = Math.hypot(x - width / 2, y - height / 2) < scale;
      return { x, y, hidden: depth < 0 && insideDisc };
    };
    const projectEcef = ([ex, ey, ez]: [number, number, number]): ScreenPoint => {
      const radius = Math.hypot(ex, ey, ez);
      return project((Math.atan2(ey, ex) * 180) / Math.PI, (Math.asin(ez / radius) * 180) / Math.PI, radius / EARTH_RADIUS_M);
    };

    context.beginPath();
    path({ type: 'Sphere' });
    context.fillStyle = '#16202a';
    context.fill();
    context.strokeStyle = '#3a4652';
    context.stroke();
    context.beginPath();
    path(geoGraticule10());
    context.strokeStyle = '#26323d';
    context.lineWidth = 0.6;
    context.stroke();
    context.beginPath();
    path({
      type: 'LineString',
      coordinates: [
        [-180, 0],
        [-90, 0],
        [0, 0],
        [90, 0],
        [180, 0],
      ],
    });
    context.strokeStyle = '#3c4c5a';
    context.stroke();

    const positions = new Map<string, ScreenPoint>();
    for (const node of scenario.groundNodes) positions.set(node.id, project(node.position.longitudeDeg, node.position.latitudeDeg, 1));
    const roles = new Map(scenario.satellites.map((satellite) => [satellite.id, satellite.role]));
    const enabled = new Map(scenario.satellites.map((satellite) => [satellite.id, satellite.enabled]));
    for (const satellite of snapshot.satellites) {
      positions.set(
        satellite.id,
        project(satellite.geodetic.longitudeDeg, satellite.geodetic.latitudeDeg, (EARTH_RADIUS_M + satellite.geodetic.altitudeM) / EARTH_RADIUS_M),
      );
    }

    if (track) {
      context.beginPath();
      let started = false;
      for (const point of track.points) {
        const screen = projectEcef(point);
        if (screen.hidden) {
          started = false;
          continue;
        }
        if (started) context.lineTo(screen.x, screen.y);
        else context.moveTo(screen.x, screen.y);
        started = true;
      }
      context.strokeStyle = 'rgba(90,169,230,0.7)';
      context.lineWidth = 1;
      context.stroke();
    }

    const routeLinks = selectedRouteLinkIds(selectedMessage);
    for (const link of snapshot.links) {
      if (!(link.active || routeLinks.has(link.id)) || link.kind === 'terrestrial') continue;
      const a = positions.get(link.nodeAId);
      const b = positions.get(link.nodeBId);
      if (!a || !b || (a.hidden && b.hidden)) continue;
      context.beginPath();
      context.moveTo(a.x, a.y);
      context.lineTo(b.x, b.y);
      context.strokeStyle = routeLinks.has(link.id) ? '#f2d16b' : linkColourHex(link);
      context.globalAlpha = a.hidden || b.hidden ? 0.25 : 0.85;
      context.lineWidth = routeLinks.has(link.id) ? 2.2 : 1;
      context.stroke();
      context.globalAlpha = 1;
    }

    hitTargets.current = [];
    for (const satellite of snapshot.satellites) {
      const role = roles.get(satellite.id);
      if (role === 'navigation' && !showNavigation) continue;
      const screen = positions.get(satellite.id);
      if (!screen) continue;
      const isSelected = selectedSatelliteId === satellite.id;
      context.globalAlpha = screen.hidden ? 0.18 : 1;
      context.fillStyle = enabled.get(satellite.id) === false ? '#e06b5f' : role === 'navigation' ? '#9b8fd0' : isSelected ? '#5aa9e6' : '#d0d6dc';
      context.beginPath();
      context.arc(screen.x, screen.y, isSelected ? 4.5 : role === 'navigation' ? 2.2 : 2.6, 0, Math.PI * 2);
      context.fill();
      if (isSelected) {
        context.fillStyle = '#d9dde2';
        context.font = '11px monospace';
        context.fillText(satellite.id, screen.x + 7, screen.y - 6);
      }
      context.globalAlpha = 1;
      if (!screen.hidden) hitTargets.current.push({ x: screen.x, y: screen.y, selection: { kind: 'satellite', id: satellite.id } });
    }
    for (const node of scenario.groundNodes) {
      const screen = positions.get(node.id);
      if (!screen || screen.hidden) continue;
      context.fillStyle = node.enabled ? '#e3e7eb' : '#e06b5f';
      context.fillRect(screen.x - 3.5, screen.y - 3.5, 7, 7);
      context.fillStyle = '#9aa3ad';
      context.font = '10px monospace';
      context.fillText(node.id, screen.x + 6, screen.y + 4);
      hitTargets.current.push({ x: screen.x, y: screen.y, selection: { kind: 'node', id: node.id } });
    }

    const moving = currentHop(selectedMessage, snapshot.simTimeMs);
    if (moving) {
      const a = positions.get(moving.hop.fromId);
      const b = positions.get(moving.hop.toId);
      if (a && b) {
        context.fillStyle = '#f2d16b';
        context.beginPath();
        context.arc(a.x + (b.x - a.x) * moving.fraction, a.y + (b.y - a.y) * moving.fraction, 5, 0, Math.PI * 2);
        context.fill();
      }
    }
  });

  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    drag.current = { x: event.clientX, y: event.clientY, rotation };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const start = drag.current;
    if (!start) return;
    setRotation([start.rotation[0] + (event.clientX - start.x) * 0.3, Math.max(-90, Math.min(90, start.rotation[1] - (event.clientY - start.y) * 0.3))]);
  };
  const onPointerUp = (event: PointerEvent<HTMLCanvasElement>) => {
    const start = drag.current;
    drag.current = null;
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 4) {
      const bounds = event.currentTarget.getBoundingClientRect();
      const x = event.clientX - bounds.left;
      const y = event.clientY - bounds.top;
      let best: { distance: number; selection: Selection } | null = null;
      for (const target of hitTargets.current) {
        const distance = Math.hypot(target.x - x, target.y - y);
        if (distance < 9 && (!best || distance < best.distance)) best = { distance, selection: target.selection };
      }
      if (best) onSelect(best.selection);
    }
  };

  return (
    <div className="view-canvas">
      <canvas
        ref={canvasRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onWheel={(event) => setZoom((current) => Math.min(3, Math.max(0.08, current * (event.deltaY < 0 ? 1.15 : 1 / 1.15))))}
        aria-label="Orbital view"
      />
      <div className="view-notice">
        WebGL unavailable — fallback orthographic Earth (graticule only). Positions from engine propagation at T+{(snapshot.simTimeMs / 1000).toFixed(1)} s.
        Drag to rotate, scroll to zoom, click to select. Selected satellite shows its Earth-fixed track for one period.
      </div>
    </div>
  );
}

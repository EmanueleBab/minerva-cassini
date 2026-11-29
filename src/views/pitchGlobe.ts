// CesiumJS layers of the pitch globe. Each function draws one layer from engine state into a primitive
// collection; nothing here computes simulation quantities, it only turns positions, link metrics and
// message hops into points, lines and labels.
//
// Layers, back to front:
//   mesh       inter-satellite links, fibre, station↔satellite links (by margin) and rain rings
//   routes     the hop path of each packet being replayed (coloured by service)
//   satellites communication satellites (cyan) and Galileo (violet)
//   stations   ground sites (role colour, red when down, amber under attack)
//   movers     packets gliding along their hops (redrawn every animation frame)
//   labels     site names, status and weather call-outs

import type * as CesiumNamespace from 'cesium';
import type { EngineSnapshot, MessageRecord, Scenario } from '../../shared/domain.ts';
import { replayHop, serviceColour, type Replay } from './pitchShared.ts';
import { rainAt } from './pitchStory.ts';
import { circleRing } from './shared.ts';

export type CesiumModule = typeof CesiumNamespace;
type Cartesian3 = InstanceType<CesiumModule['Cartesian3']>;

export interface Globe {
  cesium: CesiumModule;
  widget: InstanceType<CesiumModule['CesiumWidget']>;
  mesh: InstanceType<CesiumModule['PolylineCollection']>;
  routes: InstanceType<CesiumModule['PolylineCollection']>;
  satellites: InstanceType<CesiumModule['PointPrimitiveCollection']>;
  stations: InstanceType<CesiumModule['PointPrimitiveCollection']>;
  movers: InstanceType<CesiumModule['PointPrimitiveCollection']>;
  labels: InstanceType<CesiumModule['LabelCollection']>;
}

/** Colours of the globe (the per-service route colours live in pitchShared.SERVICE_COLOURS). */
const COLOUR = {
  space: '#05070a',
  commSatellite: '#8fd3ff',
  navSatellite: '#b9a8ff',
  isl: '#4fb3a0',
  fibre: '#e8ecf0',
  marginGood: '#4cd08a',
  marginThin: '#ffb347',
  marginBad: '#ff5a4f',
  rejected: '#e66767',
  rain: '#4aa3ff',
  storm: '#b46cff',
  gateway: '#ffffff',
  server: '#f2ba52', // brand gold: the operations centres
  terminal: '#7ee0c3',
  label: '#f2f4f6',
} as const;

/** Link margin thresholds (dB) for the green / amber / red station links. */
const MARGIN_GOOD_DB = 6;
const MARGIN_THIN_DB = 3;
/** Rain rate (mm/h) above which a station is drawn as a storm. */
const STORM_MM_PER_HOUR = 10;

/** Label placement for sites that sit close together on the globe (Darmstadt, Redu, Oberpfaffenhofen, Spain). */
const LABEL_LEFT = new Set(['REDU', 'CEBREROS', 'SANTAMARIA']);
const LABEL_BELOW = new Set(['GSOC', 'FUCINO', 'CEBREROS']);

/** Creates the widget (offline NaturalEarthII imagery, day/night lighting) and its primitive collections. */
export function createGlobe(cesium: CesiumModule, container: HTMLElement, creditContainer: HTMLElement): Globe {
  const widget = new cesium.CesiumWidget(container, {
    baseLayer: cesium.ImageryLayer.fromProviderAsync(cesium.TileMapServiceImageryProvider.fromUrl(cesium.buildModuleUrl('Assets/Textures/NaturalEarthII'))),
    terrainProvider: new cesium.EllipsoidTerrainProvider(),
    creditContainer,
    requestRenderMode: true,
    maximumRenderTimeChange: Number.POSITIVE_INFINITY,
  });
  widget.scene.backgroundColor = cesium.Color.fromCssColorString(COLOUR.space);
  widget.scene.globe.enableLighting = true;
  widget.scene.globe.dynamicAtmosphereLighting = true;
  widget.scene.globe.showGroundAtmosphere = true;
  if (widget.scene.skyAtmosphere) widget.scene.skyAtmosphere.show = true;
  widget.camera.setView({ destination: cesium.Cartesian3.fromDegrees(10, 22, 21_000_000) });
  const add = <T>(primitive: T): T => widget.scene.primitives.add(primitive) as T;
  // Added in paint order: later collections draw over earlier ones.
  return {
    cesium,
    widget,
    mesh: add(new cesium.PolylineCollection()),
    routes: add(new cesium.PolylineCollection()),
    satellites: add(new cesium.PointPrimitiveCollection()),
    stations: add(new cesium.PointPrimitiveCollection()),
    movers: add(new cesium.PointPrimitiveCollection()),
    labels: add(new cesium.LabelCollection()),
  };
}

const colour = (cesium: CesiumModule, css: string, alpha = 1) => cesium.Color.fromCssColorString(css).withAlpha(alpha);
const flat = (cesium: CesiumModule, css: string, alpha = 1) => cesium.Material.fromType('Color', { color: colour(cesium, css, alpha) });

/** Earth-fixed positions of every ground site and satellite in the snapshot (ECEF = Cesium's fixed frame). */
export function positionsOf(cesium: CesiumModule, scenario: Scenario, snapshot: EngineSnapshot): Map<string, Cartesian3> {
  const positions = new Map<string, Cartesian3>();
  for (const node of scenario.groundNodes)
    positions.set(node.id, cesium.Cartesian3.fromDegrees(node.position.longitudeDeg, node.position.latitudeDeg, node.position.altitudeM));
  for (const satellite of snapshot.satellites) positions.set(satellite.id, new cesium.Cartesian3(...satellite.ecefM));
  return positions;
}

/** Messages the globe shows: those being replayed, plus the followed one. */
export function shownMessages(
  replay: Replay,
  snapshot: EngineSnapshot,
  followService: string | null,
): { shown: MessageRecord[]; followed: MessageRecord | null } {
  const followed = replay.followed(snapshot, followService);
  const shown = replay.active(snapshot);
  if (followed && !shown.includes(followed)) shown.push(followed);
  return { shown, followed };
}

export function drawSatellites(globe: Globe, scenario: Scenario, snapshot: EngineSnapshot, positions: Map<string, Cartesian3>): void {
  const roles = new Map(scenario.satellites.map((satellite) => [satellite.id, satellite.role]));
  for (const satellite of snapshot.satellites) {
    const position = positions.get(satellite.id);
    if (!position) continue;
    const navigation = roles.get(satellite.id) === 'navigation';
    globe.satellites.add({
      position,
      pixelSize: navigation ? 5 : 3,
      color: colour(globe.cesium, navigation ? COLOUR.navSatellite : COLOUR.commSatellite, navigation ? 0.95 : 0.85),
    });
  }
}

/** Eligible inter-satellite links (faint mesh), fibre, and active station links coloured by link margin. */
export function drawLinks(globe: Globe, snapshot: EngineSnapshot, positions: Map<string, Cartesian3>): void {
  const { cesium, mesh } = globe;
  for (const link of snapshot.links) {
    const a = positions.get(link.nodeAId);
    const b = positions.get(link.nodeBId);
    if (!a || !b || !link.eligible) continue;
    if (link.kind === 'inter-satellite') {
      mesh.add({ positions: [a, b], width: 1, material: flat(cesium, COLOUR.isl, 0.16) });
    } else if (link.kind === 'terrestrial') {
      mesh.add({ positions: [a, b], width: 2, material: flat(cesium, COLOUR.fibre, 0.55) });
    } else if (link.active) {
      const margin = Math.min(link.forward.marginDb ?? 99, link.reverse.marginDb ?? 99);
      const healthy = margin >= MARGIN_GOOD_DB;
      const tint = healthy ? COLOUR.marginGood : margin >= MARGIN_THIN_DB ? COLOUR.marginThin : COLOUR.marginBad;
      mesh.add({ positions: [a, b], width: healthy ? 1.4 : 2.6, material: flat(cesium, tint, healthy ? 0.45 : 0.9) });
    }
  }
}

/** The hop path of every shown packet; rejected packets are red and the followed one glows. */
export function drawRoutes(
  globe: Globe,
  scenario: Scenario,
  replay: Replay,
  shown: MessageRecord[],
  followed: MessageRecord | null,
  positions: Map<string, Cartesian3>,
): void {
  const { cesium, routes } = globe;
  for (const message of shown) {
    const hops = message.attempts.at(-1)?.hops ?? [];
    const path = hops.flatMap((hop, index) => {
      const from = positions.get(hop.fromId);
      const to = positions.get(hop.toId);
      return from && to ? (index === 0 ? [from, to] : [to]) : [];
    });
    if (path.length < 2) continue;
    const hue = message.status === 'rejected' ? COLOUR.rejected : serviceColour(scenario, message.serviceId);
    const isFollowed = message.id === followed?.id;
    // Routes fade as their replay completes.
    const progress = Math.min(1, Math.max(0, replay.progressOf(message.id)));
    routes.add({
      positions: path,
      width: isFollowed ? 7 : 2.2,
      material: isFollowed
        ? cesium.Material.fromType('PolylineGlow', { color: colour(cesium, hue), glowPower: 0.28, taperPower: 1 })
        : flat(cesium, hue, Math.max(0.25, 0.9 - progress * 0.55)),
    });
  }
}

/** Rain rings around wet stations (radius and colour grow with the rain rate) and a rate / fade call-out. */
export function drawWeather(globe: Globe, scenario: Scenario, snapshot: EngineSnapshot, positions: Map<string, Cartesian3>): void {
  const { cesium, mesh, labels } = globe;
  const nowMs = Date.parse(scenario.epochIso) + snapshot.simTimeMs;
  for (const series of scenario.environment.precipitation) {
    const node = scenario.groundNodes.find((candidate) => candidate.id === series.siteNodeId);
    const rate = rainAt(series, nowMs);
    if (!node || rate < 0.2) continue;
    const fadeDb = Math.max(
      0,
      ...snapshot.links
        .filter((link) => link.kind === 'ground-satellite' && link.nodeAId === node.id && link.active)
        .map((link) => link.forward.rainAttenuationDb ?? 0),
    );
    const storm = rate >= STORM_MM_PER_HOUR;
    const tint = storm ? COLOUR.storm : COLOUR.rain;
    // Two concentric rings: the outer one larger and brighter.
    for (const [index, radiusKm] of [60 + rate * 9, 30 + rate * 5].entries()) {
      const ring = circleRing(node.position.latitudeDeg, node.position.longitudeDeg, radiusKm, 64).map(([longitude, latitude]) =>
        cesium.Cartesian3.fromDegrees(longitude, latitude, 3000),
      );
      mesh.add({ positions: ring, width: (storm ? 3 : 2) - index, material: flat(cesium, tint, (storm ? 0.9 : 0.6) - index * (storm ? 0.3 : 0.2)) });
    }
    labels.add({
      position: positions.get(node.id) ?? cesium.Cartesian3.fromDegrees(node.position.longitudeDeg, node.position.latitudeDeg),
      text: `${storm ? '⛈ STORM' : '☔'} ${rate.toFixed(1)} mm/h · rain fade −${fadeDb.toFixed(1)} dB`,
      font: `${storm ? '700 14px' : '600 12px'} Inter, Segoe UI, sans-serif`,
      fillColor: colour(cesium, storm ? '#e3c8ff' : '#bfe0ff'),
      showBackground: true,
      backgroundColor: colour(cesium, storm ? '#2a0f45' : COLOUR.space, 0.8),
      backgroundPadding: new cesium.Cartesian2(6, 3),
      pixelOffset: new cesium.Cartesian2(10, 16),
      horizontalOrigin: cesium.HorizontalOrigin.LEFT,
    });
  }
}

/** Ground sites with their name; red and "DOWN" when not operational, amber and "UNDER ATTACK" when targeted. */
export function drawStations(globe: Globe, scenario: Scenario, snapshot: EngineSnapshot, positions: Map<string, Cartesian3>): void {
  const { cesium, stations, labels } = globe;
  for (const node of scenario.groundNodes) {
    const position = positions.get(node.id);
    if (!position) continue;
    const down = node.enabled && !snapshot.operationalNodeIds.includes(node.id);
    // An incident targets a site when its parameters name the site's node id.
    const attacked = snapshot.activeIncidents.some((incident) => JSON.stringify(incident.kind).includes(`"${node.id}"`));
    const roleColour = node.kind === 'gateway' ? COLOUR.gateway : node.kind === 'server' ? COLOUR.server : COLOUR.terminal;
    stations.add({
      position,
      pixelSize: node.kind === 'server' ? 13 : 11,
      color: colour(cesium, down ? COLOUR.marginBad : attacked ? COLOUR.marginThin : roleColour),
      outlineColor: colour(cesium, COLOUR.space),
      outlineWidth: 2,
    });
    labels.add({
      position,
      text: `${node.name.split(' (')[0]}${down ? '  ✕ DOWN' : attacked ? '  ⚠ UNDER ATTACK' : ''}`,
      font: '600 13px Inter, Segoe UI, sans-serif',
      fillColor: colour(cesium, down ? '#ffb4aa' : attacked ? '#ffd9a0' : COLOUR.label),
      showBackground: true,
      backgroundColor: colour(cesium, COLOUR.space, 0.6),
      backgroundPadding: new cesium.Cartesian2(6, 3),
      pixelOffset: new cesium.Cartesian2(LABEL_LEFT.has(node.id) ? -10 : 10, LABEL_BELOW.has(node.id) ? 14 : -10),
      horizontalOrigin: LABEL_LEFT.has(node.id) ? cesium.HorizontalOrigin.RIGHT : cesium.HorizontalOrigin.LEFT,
    });
  }
}

/**
 * Packets at their current replay position. Returns where the followed packet is (for the camera), or
 * null when it is not in flight.
 */
export function drawMovers(
  globe: Globe,
  scenario: Scenario,
  replay: Replay,
  shown: MessageRecord[],
  followed: MessageRecord | null,
  positions: Map<string, Cartesian3>,
): Cartesian3 | null {
  const { cesium, movers } = globe;
  let followedAt: Cartesian3 | null = null;
  for (const message of shown) {
    const at = replayHop(message, replay.progressOf(message.id));
    if (!at) continue;
    const a = positions.get(at.hop.fromId);
    const b = positions.get(at.hop.toId);
    if (!a || !b) continue;
    // A radio signal travels the straight line between two antennas, so linear ECEF interpolation is exact.
    const position = cesium.Cartesian3.lerp(a, b, at.fraction, new cesium.Cartesian3());
    const isFollowed = message.id === followed?.id;
    const onLastHop = at.index === (message.attempts.at(-1)?.hops.length ?? 0) - 1;
    movers.add({
      position,
      pixelSize: isFollowed ? 16 : 8,
      color: colour(cesium, message.status === 'rejected' && onLastHop ? COLOUR.rejected : serviceColour(scenario, message.serviceId)),
      outlineColor: colour(cesium, isFollowed ? '#ffffff' : COLOUR.space),
      outlineWidth: isFollowed ? 3 : 1,
    });
    if (isFollowed) followedAt = position;
  }
  return followedAt;
}

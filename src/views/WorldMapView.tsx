// World map: MapLibre GL JS on an offline, OpenStreetMap-derived vector basemap
// (Protomaps tiles extracted by scripts/fetch-basemap.ts and served from
// data/basemap). Every satellite, node, link and packet position comes from the
// engine snapshot; the map only projects them. No tile server is contacted.

import { layers as protomapsLayers, namedFlavor } from '@protomaps/basemaps';
import { geoInterpolate } from 'd3-geo';
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, LayerSpecification, StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';
import type { EngineSnapshot, MessageRecord, Scenario } from '../../shared/domain.ts';
import { ImageryPanel } from '../panels/ImageryPanel.tsx';
import { circleRing, currentHop, linkColourHex, nodeThreatTags, selectedRouteLinkIds, type Selection } from './shared.ts';

interface Props {
  snapshot: EngineSnapshot;
  scenario: Scenario;
  selection: Selection;
  selectedMessage: MessageRecord | null;
  showNavigation: boolean;
  onSelect: (selection: Selection) => void;
  /** When set, a map click places something at that point (Design mode) instead of asking for imagery. */
  onPlacePoint?: ((latitudeDeg: number, longitudeDeg: number) => void) | undefined;
}

interface BasemapInfo {
  available: boolean;
  reason?: string;
  attribution?: string;
  datasetIdentifier?: string;
}

maplibregl.setWorkerUrl('/assets/maplibre-gl-worker.mjs');

const TURIN: [number, number] = [7.6869, 45.0703];
const ATTRIBUTION = '© OpenStreetMap contributors (ODbL) · Protomaps';

// Tile pyramid prepared by scripts/fetch-basemap.ts: z0–5 world, z6–7 Europe, z8 NW Italy/Sardinia.
const PYRAMID = [
  { id: 'world', minzoom: 0, maxzoom: 5, bounds: undefined },
  { id: 'europe', minzoom: 6, maxzoom: 7, bounds: [-12, 34, 32, 62] as [number, number, number, number] },
  { id: 'italy', minzoom: 8, maxzoom: 8, bounds: [5.5, 38.5, 10.5, 46.5] as [number, number, number, number] },
];

function basemapStyle(origin: string): StyleSpecification {
  const sources: StyleSpecification['sources'] = {};
  const styleLayers: LayerSpecification[] = [{ id: 'background', type: 'background', paint: { 'background-color': '#12161b' } }];
  const labelLayers: LayerSpecification[] = [];
  for (const level of PYRAMID) {
    sources[`osm-${level.id}`] = {
      type: 'vector',
      tiles: [`${origin}/basemap/{z}/{x}/{y}.mvt`],
      minzoom: level.minzoom,
      maxzoom: level.maxzoom,
      ...(level.bounds ? { bounds: level.bounds } : {}),
      attribution: ATTRIBUTION,
    };
    // Label (symbol) layers need a glyph server; they are omitted so the map stays fully offline.
    for (const layer of protomapsLayers(`osm-${level.id}`, namedFlavor('dark'), { lang: 'en' })) {
      if (layer.type === 'background') continue;
      if (layer.type === 'symbol') {
        // Labels only (no sprite sheet is bundled); each pyramid level labels its own zoom band so text is not doubled.
        if (layer.layout && 'icon-image' in layer.layout) continue;
        const band = level.id === 'world' ? { minzoom: 0, maxzoom: 6 } : level.id === 'europe' ? { minzoom: 6, maxzoom: 8 } : { minzoom: 8, maxzoom: 24 };
        labelLayers.push({ ...layer, id: `${level.id}-${layer.id}`, ...band } as LayerSpecification);
        continue;
      }
      styleLayers.push({ ...layer, id: `${level.id}-${layer.id}`, minzoom: level.minzoom } as LayerSpecification);
    }
  }
  return { version: 8, glyphs: `${origin}/basemap/fonts/{fontstack}/{range}.pbf`, sources, layers: [...styleLayers, ...labelLayers] };
}

type FeatureCollection = GeoJSON.FeatureCollection<GeoJSON.Geometry, Record<string, string | number | boolean>>;

export function WorldMapView({ snapshot, scenario, selection, selectedMessage, showNavigation, onSelect, onPlacePoint }: Props) {
  const container = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markers = useRef(new Map<string, maplibregl.Marker>());
  const onSelectRef = useRef(onSelect);
  const [ready, setReady] = useState(false);
  const [basemap, setBasemap] = useState<BasemapInfo | null>(null);
  const [imageryOnClick, setImageryOnClick] = useState(true);
  const [imageryPoint, setImageryPoint] = useState<{ latitudeDeg: number; longitudeDeg: number } | null>(null);
  const imageryOnClickRef = useRef(imageryOnClick);
  const placeRef = useRef(onPlacePoint);
  useEffect(() => {
    placeRef.current = onPlacePoint;
  }, [onPlacePoint]);
  const pointMarker = useRef<maplibregl.Marker | null>(null);
  useEffect(() => {
    imageryOnClickRef.current = imageryOnClick;
  }, [imageryOnClick]);
  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/basemap')
      .then((response) => response.json() as Promise<BasemapInfo>)
      .then(
        (info) => !cancelled && setBasemap(info),
        () => !cancelled && setBasemap({ available: false, reason: 'basemap metadata unavailable' }),
      );
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!container.current || mapRef.current || basemap === null) return;
    const style: StyleSpecification = basemap.available
      ? basemapStyle(window.location.origin)
      : { version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#12161b' } }] };
    const map = new maplibregl.Map({ container: container.current, style, center: TURIN, zoom: 4, attributionControl: { compact: false }, maxZoom: 12 });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');
    map.on('load', () => {
      const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };
      for (const id of ['threats', 'links', 'satellites', 'packet']) map.addSource(id, { type: 'geojson', data: empty });
      map.addLayer({ id: 'threat-fill', type: 'fill', source: 'threats', paint: { 'fill-color': '#e06b5f', 'fill-opacity': 0.16 } });
      map.addLayer({ id: 'threat-line', type: 'line', source: 'threats', paint: { 'line-color': '#e06b5f', 'line-width': 2, 'line-dasharray': [3, 2] } });
      map.addLayer({
        id: 'links',
        type: 'line',
        source: 'links',
        paint: { 'line-color': ['get', 'colour'], 'line-width': ['case', ['get', 'route'], 3, 1.3], 'line-opacity': 0.9 },
      });
      map.addLayer({
        id: 'satellites-com',
        type: 'circle',
        source: 'satellites',
        filter: ['==', ['get', 'role'], 'communication'],
        paint: {
          'circle-radius': ['case', ['get', 'selected'], 5, 2.6],
          'circle-color': ['case', ['get', 'selected'], '#e6b450', '#c7ced6'],
          'circle-stroke-width': 0,
        },
      });
      map.addLayer({
        id: 'satellites-nav',
        type: 'circle',
        source: 'satellites',
        filter: ['==', ['get', 'role'], 'navigation'],
        paint: { 'circle-radius': ['case', ['get', 'selected'], 5, 3], 'circle-color': '#9b8fd0', 'circle-stroke-color': '#12161b', 'circle-stroke-width': 1 },
      });
      map.addLayer({
        id: 'packet',
        type: 'circle',
        source: 'packet',
        paint: { 'circle-radius': 6, 'circle-color': '#ffd84d', 'circle-stroke-color': '#000', 'circle-stroke-width': 1 },
      });
      for (const layer of ['satellites-com', 'satellites-nav']) {
        map.on('click', layer, (event) => {
          const id = event.features?.[0]?.properties?.['id'];
          if (typeof id === 'string') onSelectRef.current({ kind: 'satellite', id });
        });
        map.on('mouseenter', layer, () => (map.getCanvas().style.cursor = 'pointer'));
        map.on('mouseleave', layer, () => (map.getCanvas().style.cursor = ''));
      }
      map.on('click', 'links', (event) => {
        const id = event.features?.[0]?.properties?.['id'];
        if (typeof id === 'string') onSelectRef.current({ kind: 'link', id });
      });
      // A click on empty map space asks for the latest Copernicus imagery at that point.
      map.on('click', (event) => {
        if (placeRef.current) {
          placeRef.current(event.lngLat.lat, event.lngLat.lng);
          return;
        }
        if (!imageryOnClickRef.current) return;
        if (map.queryRenderedFeatures(event.point, { layers: ['links', 'satellites-com', 'satellites-nav'] }).length > 0) return;
        setImageryPoint({ latitudeDeg: event.lngLat.lat, longitudeDeg: event.lngLat.lng });
      });
      setReady(true);
    });
    mapRef.current = map;
    const nodeMarkers = markers.current;
    return () => {
      map.remove();
      mapRef.current = null;
      nodeMarkers.clear();
      setReady(false);
    };
  }, [basemap]);

  // Ground nodes: HTML markers (few, labelled without a glyph server).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    for (const node of scenario.groundNodes) {
      let marker = markers.current.get(node.id);
      if (!marker) {
        const element = document.createElement('button');
        element.className = 'map-node';
        element.type = 'button';
        element.addEventListener('click', (event) => {
          event.stopPropagation();
          onSelectRef.current({ kind: 'node', id: node.id });
        });
        marker = new maplibregl.Marker({
          element,
          anchor: node.kind === 'userTerminal' ? 'right' : node.kind === 'server' ? 'bottom' : 'left',
          offset: node.kind === 'server' ? [0, -6] : [0, 0],
        })
          .setLngLat([node.position.longitudeDeg, node.position.latitudeDeg])
          .addTo(map);
        markers.current.set(node.id, marker);
      }
      const element = marker.getElement();
      const tags = nodeThreatTags(node.id, snapshot.activeIncidents, scenario);
      element.textContent = tags.length > 0 ? `${node.id} ⚠ ${tags.join(' · ')}` : node.id;
      element.setAttribute('aria-label', `Ground node ${node.id}`);
      element.classList.toggle('selected', selection?.kind === 'node' && selection.id === node.id);
      element.classList.toggle('disabled', !node.enabled);
      element.classList.toggle('down', node.enabled && !snapshot.operationalNodeIds.includes(node.id));
      element.classList.toggle('threatened', tags.length > 0);
    }
  }, [ready, scenario, selection, snapshot.activeIncidents, snapshot.operationalNodeIds]);

  // Engine state → GeoJSON overlays.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const routeLinks = selectedRouteLinkIds(selectedMessage);
    const lonLat = new Map<string, [number, number]>();
    for (const node of scenario.groundNodes) lonLat.set(node.id, [node.position.longitudeDeg, node.position.latitudeDeg]);
    for (const satellite of snapshot.satellites) lonLat.set(satellite.id, [satellite.geodetic.longitudeDeg, satellite.geodetic.latitudeDeg]);
    const roles = new Map(scenario.satellites.map((satellite) => [satellite.id, satellite.role]));

    const links: FeatureCollection = { type: 'FeatureCollection', features: [] };
    for (const link of snapshot.links) {
      if (link.kind === 'inter-satellite' || !(link.active || routeLinks.has(link.id))) continue;
      const a = lonLat.get(link.nodeAId);
      const b = lonLat.get(link.nodeBId);
      if (!a || !b) continue;
      const route = routeLinks.has(link.id);
      links.features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: [a, b] },
        properties: { id: link.id, route, colour: route ? '#ffd84d' : linkColourHex(link) },
      });
    }
    const satellites: FeatureCollection = { type: 'FeatureCollection', features: [] };
    for (const satellite of snapshot.satellites) {
      const role = roles.get(satellite.id) ?? 'communication';
      if (role === 'navigation' && !showNavigation) continue;
      satellites.features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [satellite.geodetic.longitudeDeg, satellite.geodetic.latitudeDeg] },
        properties: { id: satellite.id, role, selected: selection?.kind === 'satellite' && selection.id === satellite.id },
      });
    }
    const packet: FeatureCollection = { type: 'FeatureCollection', features: [] };
    const moving = currentHop(selectedMessage, snapshot.simTimeMs);
    if (moving) {
      const a = lonLat.get(moving.hop.fromId);
      const b = lonLat.get(moving.hop.toId);
      if (a && b)
        packet.features.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: geoInterpolate(a, b)(moving.fraction) },
          properties: { id: 'packet' },
        });
    }
    (map.getSource('links') as GeoJSONSource | undefined)?.setData(links);
    (map.getSource('satellites') as GeoJSONSource | undefined)?.setData(satellites);
    (map.getSource('packet') as GeoJSONSource | undefined)?.setData(packet);
    const threats: FeatureCollection = { type: 'FeatureCollection', features: [] };
    for (const incident of snapshot.activeIncidents) {
      if (incident.kind.type !== 'gnssJamming') continue;
      threats.features.push({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [circleRing(incident.kind.latitudeDeg, incident.kind.longitudeDeg, incident.kind.radiusKm)] },
        properties: { id: incident.id, name: incident.name },
      });
    }
    (map.getSource('threats') as GeoJSONSource | undefined)?.setData(threats);
  }, [ready, snapshot, scenario, selection, selectedMessage, showNavigation]);

  // Marker at the imagery point.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    pointMarker.current?.remove();
    pointMarker.current = null;
    if (!imageryPoint) return;
    const element = document.createElement('div');
    element.className = 'imagery-point';
    pointMarker.current = new maplibregl.Marker({ element }).setLngLat([imageryPoint.longitudeDeg, imageryPoint.latitudeDeg]).addTo(map);
  }, [ready, imageryPoint]);

  return (
    <div className="view-canvas">
      <div ref={container} className="maplibre-container" role="region" aria-label="World map" />
      {onPlacePoint ? <div className="place-banner">Click anywhere on the map to place the new gateway</div> : null}
      <label className="imagery-toggle">
        <input type="checkbox" checked={imageryOnClick} onChange={(event) => setImageryOnClick(event.target.checked)} /> Copernicus imagery on click
      </label>
      {imageryPoint ? (
        <ImageryPanel latitudeDeg={imageryPoint.latitudeDeg} longitudeDeg={imageryPoint.longitudeDeg} onClose={() => setImageryPoint(null)} />
      ) : null}
      <div className="view-notice">
        {basemap?.available
          ? `Basemap: ${basemap.datasetIdentifier ?? 'offline OSM-derived tiles'} (served locally, no tile server contacted). Satellites at sub-satellite points from engine propagation.`
          : `No basemap: ${basemap?.reason ?? 'loading…'}. Engine positions are still drawn.`}
      </div>
    </div>
  );
}

// Link eligibility. A satellite link exists only when geometry, Earth/terrain
// obstruction, band compatibility, equipment state and the RF budget all allow
// it — line of sight alone is never sufficient. Each evaluation records its
// reasons so the inspector can explain why a link is or is not usable.

import type {
  DirectionalLinkMetrics,
  EnvironmentConfig,
  GroundRadioInterface,
  LinkState,
  SatelliteBandPayload,
  ScenarioGroundNode,
  ScenarioSatellite,
  ScenarioTerrestrialLink,
} from '../../shared/domain.ts';
import { cloudPathAttenuationDb } from '../environment/cloudAttenuation.ts';
import { scintillationFadeDb as p618ScintillationDb } from '../environment/scintillation.ts';
import { lookupCloudWater, lookupPrecipitation } from '../environment/precipitation.ts';
import { rainPathAttenuation } from '../environment/rainAttenuation.ts';
import { lookAngles, norm, SPEED_OF_LIGHT_M_PER_S, segmentClearsEarth, subtract, type Vector3 } from '../orbital/frames.ts';
import { BAND_FREQUENCY_GHZ, evaluateLinkBudget } from '../satellite-links/linkBudget.ts';

const FIBRE_PROPAGATION_SPEED_M_PER_S = 2.0e8;
const ISL_GRAZING_ALTITUDE_M = 80_000;

export interface LinkEvaluationContext {
  unixMs: number;
  environment: EnvironmentConfig;
  satellitePositions: ReadonlyMap<string, Vector3>;
  operationalNodeIds: ReadonlySet<string>;
  failedSatelliteIds: ReadonlySet<string>;
  cutTerrestrialLinkIds: ReadonlySet<string>;
  /** Per ground node, horizon elevation per integer azimuth; null entries/arrays mean unknown terrain. */
  horizonMasks: ReadonlyMap<string, Array<number | null>>;
}

export function groundSatelliteLinkId(nodeId: string, satelliteId: string, band: string): string {
  return `sl:${nodeId}:${satelliteId}:${band}`;
}

function emptyDirection(fromId: string, toId: string, capacityBitsPerSecond: number): DirectionalLinkMetrics {
  return {
    fromId,
    toId,
    frequencyGHz: null,
    freeSpaceLossDb: null,
    rainAttenuationDb: null,
    rainRateMmPerHour: null,
    cloudAttenuationDb: null,
    scintillationFadeDb: null,
    carrierToNoiseDensityDbHz: null,
    esN0Db: null,
    modcodId: null,
    marginDb: null,
    capacityBitsPerSecond,
  };
}

function evaluateGroundSatelliteLink(
  node: ScenarioGroundNode,
  radio: GroundRadioInterface,
  satellite: ScenarioSatellite,
  payload: SatelliteBandPayload,
  satelliteEcef: Vector3,
  context: LinkEvaluationContext,
): LinkState | null {
  const look = lookAngles(node.position, satelliteEcef);
  if (look.elevationDeg < 0) return null; // below the horizon: not a candidate at all
  const reasons: string[] = [];
  const notes: string[] = [];
  let eligible = true;
  if (!context.operationalNodeIds.has(node.id)) {
    eligible = false;
    reasons.push(`${node.id} not operational`);
  }
  if (!radio.enabled) {
    eligible = false;
    reasons.push(`interface ${radio.id} disabled`);
  }
  if (!satellite.enabled || context.failedSatelliteIds.has(satellite.id)) {
    eligible = false;
    reasons.push(`${satellite.id} not operational`);
  }
  if (look.elevationDeg < radio.elevationMaskDeg) {
    eligible = false;
    reasons.push(`elevation ${look.elevationDeg.toFixed(1)}° below mask ${radio.elevationMaskDeg}°`);
  }

  let terrainEvidence: LinkState['terrainEvidence'] = 'unknown';
  const mask = context.horizonMasks.get(node.id);
  const horizon = mask?.[Math.floor(look.azimuthDeg) % 360];
  if (horizon === undefined || horizon === null) {
    notes.push('terrain: Unknown (no elevation data for this direction)');
  } else if (look.elevationDeg <= horizon) {
    terrainEvidence = 'obstructed';
    eligible = false;
    reasons.push(`terrain horizon ${horizon.toFixed(1)}° blocks elevation ${look.elevationDeg.toFixed(1)}°`);
  } else {
    terrainEvidence = 'clear';
  }

  const frequencyGHz = BAND_FREQUENCY_GHZ[radio.band];
  let rainAttenuationDb: number | null = null;
  let rainRateMmPerHour: number | null = null;
  if (context.environment.enabled) {
    const precipitation = lookupPrecipitation(context.environment, node.id, context.unixMs);
    if (precipitation) {
      rainRateMmPerHour = precipitation.representativeRateMmPerHour;
      rainAttenuationDb = rainPathAttenuation(
        frequencyGHz,
        precipitation.representativeRateMmPerHour,
        Math.max(look.elevationDeg, 5),
        context.environment.rainHeightKm,
        node.position.altitudeM / 1000,
      ).pathAttenuationDb;
    } else {
      notes.push(`precipitation: no data for ${node.id} at this time — rain attenuation Unknown (0 dB applied)`);
    }
  } else {
    notes.push('environment disabled: rain attenuation not applied');
  }
  let cloudAttenuationDb: number | null = null;
  if (context.environment.enabled && context.environment.cloudLiquidWater.length > 0) {
    const cloud = lookupCloudWater(context.environment, node.id, context.unixMs);
    if (cloud) cloudAttenuationDb = cloudPathAttenuationDb(frequencyGHz, cloud.liquidWaterKgPerM2, look.elevationDeg);
    else notes.push(`cloud: no ERA5 cloud water for ${node.id} at this time — cloud attenuation Unknown (0 dB applied)`);
  }
  let scintillationFadeDb: number | null = null;
  if (context.environment.enabled) {
    const site = context.environment.scintillation.sites.find((candidate) => candidate.siteNodeId === node.id);
    if (site) {
      scintillationFadeDb = p618ScintillationDb({
        frequencyGHz,
        elevationDeg: look.elevationDeg,
        antennaDiameterM: radio.antennaDiameterM,
        wetRefractivity: site.wetRefractivity,
        timePercent: context.environment.scintillation.timePercent,
      });
    }
  }
  // Atmospheric loss applied in the budget: rain (P.838/P.618) + cloud (P.840) + scintillation fade
  // exceeded p % of the time (P.618 § 2.4.1, applied as a margin).
  const appliedRainDb = (rainAttenuationDb ?? 0) + (cloudAttenuationDb ?? 0) + (scintillationFadeDb ?? 0);

  const uplink = evaluateLinkBudget({
    rangeM: look.rangeM,
    frequencyGHz,
    transmitterEirpDbw: radio.eirpDbw,
    receiverGOverTDbPerK: payload.gOverTDbPerK,
    symbolRateBaud: radio.uplinkSymbolRateBaud,
    rainAttenuationDb: appliedRainDb,
    adaptation: radio.adaptation,
    ccmModcodId: radio.ccmModcodId,
  });
  const downlink = evaluateLinkBudget({
    rangeM: look.rangeM,
    frequencyGHz,
    transmitterEirpDbw: payload.eirpDbw,
    receiverGOverTDbPerK: radio.gOverTDbPerK,
    symbolRateBaud: payload.downlinkSymbolRateBaud,
    rainAttenuationDb: appliedRainDb,
    adaptation: radio.adaptation,
    ccmModcodId: radio.ccmModcodId,
  });
  const direction = (fromId: string, toId: string, budget: typeof uplink): DirectionalLinkMetrics => ({
    fromId,
    toId,
    frequencyGHz,
    freeSpaceLossDb: budget.freeSpaceLossDb,
    rainAttenuationDb,
    rainRateMmPerHour,
    cloudAttenuationDb,
    scintillationFadeDb,
    carrierToNoiseDensityDbHz: budget.carrierToNoiseDensityDbHz,
    esN0Db: budget.esN0Db,
    modcodId: budget.selection.modcod?.id ?? null,
    marginDb: budget.selection.marginDb,
    capacityBitsPerSecond: eligible ? budget.capacityBitsPerSecond : 0,
  });
  if (uplink.capacityBitsPerSecond === 0 && downlink.capacityBitsPerSecond === 0) {
    eligible = false;
    reasons.push(`RF: Es/N0 up ${uplink.esN0Db.toFixed(1)} dB / down ${downlink.esN0Db.toFixed(1)} dB below ${radio.adaptation} threshold`);
  } else if (uplink.capacityBitsPerSecond === 0 || downlink.capacityBitsPerSecond === 0) {
    notes.push(`RF: ${uplink.capacityBitsPerSecond === 0 ? 'uplink' : 'downlink'} below ${radio.adaptation} threshold (one direction only)`);
  }
  if (eligible) reasons.unshift('eligible');

  return {
    id: groundSatelliteLinkId(node.id, satellite.id, radio.band),
    kind: 'ground-satellite',
    nodeAId: node.id,
    nodeBId: satellite.id,
    band: radio.band,
    interfaceId: radio.id,
    eligible,
    active: false,
    reasons,
    notes,
    rangeM: look.rangeM,
    rangeRateMps: null,
    dopplerShiftHz: null,
    elevationDeg: look.elevationDeg,
    azimuthDeg: look.azimuthDeg,
    propagationDelayMs: (look.rangeM / SPEED_OF_LIGHT_M_PER_S) * 1000,
    terrainEvidence,
    forward: direction(node.id, satellite.id, uplink),
    reverse: direction(satellite.id, node.id, downlink),
  };
}

function evaluateInterSatelliteLink(
  a: ScenarioSatellite,
  b: ScenarioSatellite,
  positionA: Vector3,
  positionB: Vector3,
  context: LinkEvaluationContext,
): LinkState | null {
  if (!a.isl || !b.isl) return null;
  const reasons: string[] = [];
  let eligible = true;
  if (a.isl.interfaceType !== b.isl.interfaceType) {
    eligible = false;
    reasons.push(`incompatible ISL interfaces ${a.isl.interfaceType} / ${b.isl.interfaceType}`);
  }
  for (const satellite of [a, b]) {
    if (!satellite.enabled || context.failedSatelliteIds.has(satellite.id)) {
      eligible = false;
      reasons.push(`${satellite.id} not operational`);
    }
  }
  const rangeM = norm(subtract(positionA, positionB));
  const maxRangeM = Math.min(a.isl.maxRangeKm, b.isl.maxRangeKm) * 1000;
  if (rangeM > maxRangeM) {
    eligible = false;
    reasons.push(`range ${(rangeM / 1000).toFixed(0)} km exceeds ${(maxRangeM / 1000).toFixed(0)} km`);
  }
  if (!segmentClearsEarth(positionA, positionB, ISL_GRAZING_ALTITUDE_M)) {
    eligible = false;
    reasons.push('Earth/atmosphere obstruction');
  }
  if (eligible) reasons.unshift('eligible');
  const capacity = eligible ? Math.min(a.isl.capacityBitsPerSecond, b.isl.capacityBitsPerSecond) : 0;
  const [first, second] = a.id < b.id ? [a, b] : [b, a];
  return {
    id: `isl:${first.id}:${second.id}`,
    kind: 'inter-satellite',
    nodeAId: first.id,
    nodeBId: second.id,
    band: null,
    interfaceId: a.isl.interfaceType,
    eligible,
    active: eligible,
    reasons,
    notes: [],
    rangeM,
    rangeRateMps: null,
    dopplerShiftHz: null,
    elevationDeg: null,
    azimuthDeg: null,
    propagationDelayMs: (rangeM / SPEED_OF_LIGHT_M_PER_S) * 1000,
    terrainEvidence: 'not-applicable',
    forward: emptyDirection(first.id, second.id, capacity),
    reverse: emptyDirection(second.id, first.id, capacity),
  };
}

function evaluateTerrestrialLink(link: ScenarioTerrestrialLink, context: LinkEvaluationContext): LinkState {
  const reasons: string[] = [];
  let eligible = link.enabled;
  if (!link.enabled) reasons.push('link disabled');
  if (context.cutTerrestrialLinkIds.has(link.id)) {
    eligible = false;
    reasons.push('link cut (incident)');
  }
  for (const nodeId of [link.nodeAId, link.nodeBId]) {
    if (!context.operationalNodeIds.has(nodeId)) {
      eligible = false;
      reasons.push(`${nodeId} not operational`);
    }
  }
  if (eligible) reasons.unshift('eligible');
  const capacity = eligible ? link.capacityBitsPerSecond : 0;
  return {
    id: link.id,
    kind: 'terrestrial',
    nodeAId: link.nodeAId,
    nodeBId: link.nodeBId,
    band: null,
    interfaceId: null,
    eligible,
    active: eligible,
    reasons,
    notes: [],
    rangeM: link.lengthKm * 1000,
    rangeRateMps: null,
    dopplerShiftHz: null,
    elevationDeg: null,
    azimuthDeg: null,
    propagationDelayMs: ((link.lengthKm * 1000) / FIBRE_PROPAGATION_SPEED_M_PER_S) * 1000,
    terrainEvidence: 'not-applicable',
    forward: emptyDirection(link.nodeAId, link.nodeBId, capacity),
    reverse: emptyDirection(link.nodeBId, link.nodeAId, capacity),
  };
}

export function evaluateLinks(
  groundNodes: ScenarioGroundNode[],
  satellites: ScenarioSatellite[],
  terrestrialLinks: ScenarioTerrestrialLink[],
  context: LinkEvaluationContext,
): LinkState[] {
  const links: LinkState[] = [];
  const communicationSatellites = satellites.filter((satellite) => satellite.role === 'communication');
  for (const node of groundNodes) {
    for (const radio of node.interfaces) {
      for (const satellite of communicationSatellites) {
        const payload = satellite.bands.find((candidate) => candidate.band === radio.band);
        const position = context.satellitePositions.get(satellite.id);
        if (!payload || !position) continue; // band incompatible or satellite not in scenario
        const link = evaluateGroundSatelliteLink(node, radio, satellite, payload, position, context);
        if (link) links.push(link);
      }
    }
  }
  const byId = new Map(communicationSatellites.map((satellite) => [satellite.id, satellite]));
  const seenPairs = new Set<string>();
  for (const satellite of communicationSatellites) {
    for (const neighbourId of satellite.isl?.neighbourSatelliteIds ?? []) {
      const neighbour = byId.get(neighbourId);
      const key = [satellite.id, neighbourId].sort().join('|');
      const positionA = context.satellitePositions.get(satellite.id);
      const positionB = context.satellitePositions.get(neighbourId);
      if (!neighbour || seenPairs.has(key) || !positionA || !positionB) continue;
      seenPairs.add(key);
      const link = evaluateInterSatelliteLink(satellite, neighbour, positionA, positionB, context);
      if (link) links.push(link);
    }
  }
  for (const link of terrestrialLinks) links.push(evaluateTerrestrialLink(link, context));
  return links;
}

/** Capacity in the direction of travel, 0 when the link cannot carry traffic that way. */
export function capacityTowards(link: LinkState, fromId: string): number {
  if (link.forward.fromId === fromId) return link.forward.capacityBitsPerSecond;
  if (link.reverse.fromId === fromId) return link.reverse.capacityBitsPerSecond;
  return 0;
}

export function directionMetrics(link: LinkState, fromId: string): DirectionalLinkMetrics {
  return link.forward.fromId === fromId ? link.forward : link.reverse;
}

export function otherEnd(link: LinkState, nodeId: string): string {
  return link.nodeAId === nodeId ? link.nodeBId : link.nodeAId;
}

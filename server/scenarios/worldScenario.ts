// "Global Space Ground Segment — Resilience Exercise" (world scale).
//
// REAL: the 11 site locations (public coordinates of ESA ESTRACK stations, ESA/DLR operations centres,
// the Telespazio Fucino centre and KSAT SvalSat; sources below), the communication-satellite orbits
// (CelesTrak GP element sets of the OneWeb constellation propagated with SGP4), the Galileo almanac,
// status and NAGU notices, Copernicus ERA5 weather where fetched for a site, and the Copernicus CSV
// catalogue bytes carried by the distribution service.
// FICTIONAL: everything about the network itself — which sites act as gateways or terminals, all
// equipment parameters, the fibre links, the optical inter-satellite links on the real orbits, the
// services, contracts and the attack story. Nothing here represents how ESA, DLR, Telespazio, KSAT or
// OneWeb actually operate these sites or satellites.

import type {
  FixtureKind,
  GroundRadioInterface,
  PrecipitationSeries,
  Requirement,
  Scenario,
  ScenarioGroundNode,
  ScenarioSatellite,
  ScenarioTerrestrialLink,
  ScheduledIncident,
  ServiceFlow,
} from '../../shared/domain.ts';
import type { LoadedDatasets } from '../data/datasets.ts';
import { geodeticToEcef, norm, subtract, type Vector3 } from '../orbital/frames.ts';
import { propagateOrbitEcef } from '../orbital/propagate.ts';
import {
  cloudWaterFromDatasets,
  DEFAULT_EPOCH_ISO,
  gpCommunicationConstellation,
  navigationConstellation,
  wetRefractivityFromDatasets,
} from './defaultScenario.ts';

const DURATION_S = 600;

export interface WorldSite {
  id: string;
  name: string;
  /** Real-world operator of the site (for attribution only; their role here is fictional). */
  realOperator: string;
  country: string;
  latitudeDeg: number;
  longitudeDeg: number;
  /** Height above the ellipsoid used by the model: published value where stated, otherwise 0 m (documented). */
  altitudeM: number;
  altitudePublished: boolean;
  source: string;
  kind: ScenarioGroundNode['kind'];
}

/** Public coordinates, retrieved 2026-11-29 from the cited pages (decimal values as printed there). */
export const WORLD_SITES: WorldSite[] = [
  {
    id: 'ESOC',
    name: 'ESOC Darmstadt',
    realOperator: 'ESA',
    country: 'Germany',
    latitudeDeg: 49.87111,
    longitudeDeg: 8.62278,
    altitudeM: 0,
    altitudePublished: false,
    source: 'https://en.wikipedia.org/wiki/European_Space_Operations_Centre',
    kind: 'server',
  },
  {
    id: 'GSOC',
    name: 'GSOC Oberpfaffenhofen',
    realOperator: 'DLR',
    country: 'Germany',
    latitudeDeg: 48.087453,
    longitudeDeg: 11.281474,
    altitudeM: 0,
    altitudePublished: false,
    source: 'https://en.wikipedia.org/wiki/German_Space_Operations_Center',
    kind: 'server',
  },
  {
    id: 'FUCINO',
    name: 'Fucino Space Centre',
    realOperator: 'Telespazio',
    country: 'Italy',
    latitudeDeg: 41.979,
    longitudeDeg: 13.6007,
    altitudeM: 0,
    altitudePublished: false,
    source: 'https://en.wikipedia.org/wiki/Fucino_Space_Centre',
    kind: 'gateway',
  },
  {
    id: 'REDU',
    name: 'Redu Station',
    realOperator: 'ESA',
    country: 'Belgium',
    latitudeDeg: 50.001889,
    longitudeDeg: 5.146656,
    altitudeM: 387,
    altitudePublished: true,
    source: 'https://en.wikipedia.org/wiki/Redu_Station',
    kind: 'gateway',
  },
  {
    id: 'CEBREROS',
    name: 'Cebreros Station',
    realOperator: 'ESA',
    country: 'Spain',
    latitudeDeg: 40.4528,
    longitudeDeg: -4.3676,
    altitudeM: 794,
    altitudePublished: true,
    source: 'https://en.wikipedia.org/wiki/Cebreros_Station',
    kind: 'gateway',
  },
  {
    id: 'KIRUNA',
    name: 'Kiruna Station',
    realOperator: 'ESA / SSC',
    country: 'Sweden',
    latitudeDeg: 67.857128,
    longitudeDeg: 20.964325,
    altitudeM: 0,
    altitudePublished: false,
    source: 'https://en.wikipedia.org/wiki/Kiruna_Station',
    kind: 'gateway',
  },
  {
    id: 'SVALSAT',
    name: 'SvalSat',
    realOperator: 'KSAT',
    country: 'Norway (Svalbard)',
    latitudeDeg: 78.2297722,
    longitudeDeg: 15.4077861,
    altitudeM: 0,
    altitudePublished: false,
    source: 'https://en.wikipedia.org/wiki/SvalSat',
    kind: 'userTerminal',
  },
  {
    id: 'SANTAMARIA',
    name: 'Santa Maria Station',
    realOperator: 'ESA',
    country: 'Portugal (Azores)',
    latitudeDeg: 36.99725,
    longitudeDeg: -25.1357222,
    altitudeM: 0,
    altitudePublished: false,
    source: 'https://en.wikipedia.org/wiki/Santa_Maria_Island_Station',
    kind: 'userTerminal',
  },
  {
    id: 'KOUROU',
    name: 'Kourou Station',
    realOperator: 'ESA',
    country: 'French Guiana',
    latitudeDeg: 5.251,
    longitudeDeg: -52.805,
    altitudeM: 0,
    altitudePublished: false,
    source: 'https://en.wikipedia.org/wiki/ESTRACK',
    kind: 'userTerminal',
  },
  {
    id: 'MALARGUE',
    name: 'Malargüe Station',
    realOperator: 'ESA',
    country: 'Argentina',
    latitudeDeg: -35.776,
    longitudeDeg: -69.3982,
    altitudeM: 1550,
    altitudePublished: true,
    source: 'https://en.wikipedia.org/wiki/Malarg%C3%BCe_Station',
    kind: 'userTerminal',
  },
  {
    id: 'NEWNORCIA',
    name: 'New Norcia Station',
    realOperator: 'ESA',
    country: 'Australia',
    latitudeDeg: -31.0482,
    longitudeDeg: 116.191,
    altitudeM: 252,
    altitudePublished: true,
    source: 'https://en.wikipedia.org/wiki/New_Norcia_Station',
    kind: 'userTerminal',
  },
];

export const WORLD_SITE_IDS = WORLD_SITES.map((site) => site.id);

function radio(id: string, gateway: boolean): GroundRadioInterface {
  return {
    id,
    band: 'Ka',
    eirpDbw: gateway ? 60 : 50,
    gOverTDbPerK: gateway ? 14 : 12,
    uplinkSymbolRateBaud: gateway ? 20e6 : 2e6,
    adaptation: 'ACM',
    ccmModcodId: null,
    elevationMaskDeg: 10,
    enabled: true,
    antennaDiameterM: gateway ? 3.7 : 1.2,
  };
}

function nodes(): ScenarioGroundNode[] {
  return WORLD_SITES.map((site, index) => ({
    id: site.id,
    name: `${site.name} (${site.country})`,
    kind: site.kind,
    siteId: `site-${site.id.toLowerCase()}`,
    position: { latitudeDeg: site.latitudeDeg, longitudeDeg: site.longitudeDeg, altitudeM: site.altitudeM + 10 },
    enabled: true,
    antennaCount: site.kind === 'gateway' ? 4 : site.kind === 'userTerminal' ? 1 : 0,
    interfaces: site.kind === 'server' ? [] : [radio(`${site.id}/ka`, site.kind === 'gateway')],
    topologyPosition: { x: 80 + (index % 4) * 240, y: 80 + Math.floor(index / 4) * 180 },
  }));
}

function greatCircleKm(a: WorldSite, b: WorldSite): number {
  const toRad = Math.PI / 180;
  const dLat = (b.latitudeDeg - a.latitudeDeg) * toRad;
  const dLon = (b.longitudeDeg - a.longitudeDeg) * toRad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitudeDeg * toRad) * Math.cos(b.latitudeDeg * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** Fictional terrestrial fibre in Europe; length = great circle × 1.3 route factor (assumption). */
function fibre(): ScenarioTerrestrialLink[] {
  const site = (id: string) => WORLD_SITES.find((candidate) => candidate.id === id) as WorldSite;
  const pairs: Array<[string, string]> = [
    ['REDU', 'ESOC'],
    ['CEBREROS', 'ESOC'],
    ['FUCINO', 'ESOC'],
    ['KIRUNA', 'ESOC'],
    ['GSOC', 'ESOC'],
    ['FUCINO', 'GSOC'],
    ['REDU', 'GSOC'],
  ];
  return pairs.map(([a, b]) => ({
    id: `TL-${a}-${b}`,
    name: `Fibre ${site(a).name} ↔ ${site(b).name}`,
    nodeAId: a,
    nodeBId: b,
    capacityBitsPerSecond: 10e9,
    lengthKm: Math.round(greatCircleKm(site(a), site(b)) * 1.3),
    enabled: true,
  }));
}

/**
 * Real OneWeb orbits with a FICTIONAL optical ISL payload: two in-plane neighbours (nearest ahead/behind
 * in the same orbital plane) and the nearest satellite of each adjacent plane, chosen once at the epoch.
 * Planes are clusters of right ascension of the ascending node; no link crosses the counter-rotating seam.
 */
export function withFictionalIsl(satellites: ScenarioSatellite[], epochIso: string): ScenarioSatellite[] {
  const epochMs = Date.parse(epochIso);
  const entries = satellites
    .map((satellite) => {
      const orbit = satellite.orbit;
      const raan = orbit.kind === 'sgp4-omm' ? orbit.raanDeg : null;
      const position = propagateOrbitEcef(orbit, epochMs).ecefM;
      return raan === null || !position ? null : { satellite, raan, position };
    })
    .filter((entry): entry is { satellite: ScenarioSatellite; raan: number; position: Vector3 } => entry !== null)
    .sort((a, b) => a.raan - b.raan);
  const planes: (typeof entries)[] = [];
  for (const entry of entries) {
    const plane = planes.at(-1);
    const last = plane?.at(-1);
    if (plane && last && entry.raan - last.raan < 4) plane.push(entry);
    else planes.push([entry]);
  }
  const distance = (a: Vector3, b: Vector3) => norm(subtract(a, b));
  const neighbours = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (a === b) return;
    (neighbours.get(a) ?? neighbours.set(a, new Set()).get(a))?.add(b);
    (neighbours.get(b) ?? neighbours.set(b, new Set()).get(b))?.add(a);
  };
  planes.forEach((plane, planeIndex) => {
    for (const entry of plane) {
      const others = plane
        .filter((candidate) => candidate !== entry)
        .sort((a, b) => distance(a.position, entry.position) - distance(b.position, entry.position));
      for (const other of others.slice(0, 2)) link(entry.satellite.id, other.satellite.id);
      const next = planes[planeIndex + 1];
      if (next && next[0] && plane[0] && next[0].raan - (plane.at(-1)?.raan ?? 0) < 30) {
        const nearest = [...next].sort((a, b) => distance(a.position, entry.position) - distance(b.position, entry.position))[0];
        if (nearest && distance(nearest.position, entry.position) < 4_500_000) link(entry.satellite.id, nearest.satellite.id);
      }
    }
  });
  return satellites.map((satellite) => ({
    ...satellite,
    isl: neighbours.has(satellite.id)
      ? {
          interfaceType: 'optical-1550nm',
          maxRangeKm: 6000,
          capacityBitsPerSecond: 10e9,
          neighbourSatelliteIds: [...(neighbours.get(satellite.id) ?? [])].sort(),
        }
      : null,
  }));
}

function service(
  id: string,
  name: string,
  source: string,
  destination: string,
  payloadBytes: number,
  intervalMs: number,
  deadlineMs: number,
  extra: Partial<ServiceFlow> = {},
): ServiceFlow {
  return {
    id,
    name,
    sourceNodeId: source,
    destinationNodeId: destination,
    senderIdentityId: `id-${source.toLowerCase()}`,
    recipientIdentityId: `id-${destination.toLowerCase()}`,
    payloadBytes,
    intervalMs,
    startS: 2,
    endS: DURATION_S,
    deadlineMs,
    noRoutePolicy: 'queue',
    maxQueueMs: 5000,
    eligibilityConditionId: null,
    ...extra,
  };
}

const delivery = (maxDelayMs: number): Requirement[] => [
  { kind: 'maxDeliveryDelay', maxDelayMs, minOnTimeRatio: 0.95 },
  { kind: 'minDeliveryRatio', minRatio: 0.95 },
  { kind: 'requiredAuthentication' },
];

function fixture(id: string, name: string, startS: number, serviceId: string, kind: FixtureKind): ScheduledIncident {
  return { id, name, startS, endS: null, kind: { type: 'protectedMessageFixture', serviceId, fixture: kind } };
}

/** Kourou storm stress test: peak rain rate and window of the scripted tropical cell (labelled Synthetic). */
export const KOUROU_STORM = { startS: 40, endS: 110, peakMmPerHour: 95 };

/**
 * One-minute precipitation for Kourou: the real ERA5 hourly mean (when fetched) with a scripted tropical rain
 * cell on top during KOUROU_STORM. The series is labelled Synthetic because it is no longer the observation.
 */
export function withStormCell(era5: PrecipitationSeries | null, epochIso: string): PrecipitationSeries {
  const epochMs = Date.parse(epochIso);
  const era5At = (timeMs: number) => {
    if (!era5) return 0;
    const intervalMs = era5.accumulationIntervalS * 1000;
    const sample = era5.samples.find((candidate) => {
      const endMs = Date.parse(candidate.timeIso);
      return timeMs <= endMs && timeMs > endMs - intervalMs;
    });
    return sample?.meanRateMmPerHour ?? 0;
  };
  const samples = [];
  for (let minute = 0; minute * 60 <= DURATION_S + 60; minute++) {
    const centreS = minute * 60 - 30;
    const phase = (centreS - KOUROU_STORM.startS) / (KOUROU_STORM.endS - KOUROU_STORM.startS);
    const storm = phase >= 0 && phase <= 1 ? KOUROU_STORM.peakMmPerHour * Math.sin(Math.PI * phase) : 0;
    const rate = Math.max(storm, era5At(epochMs + centreS * 1000));
    samples.push({ timeIso: new Date(epochMs + minute * 60_000).toISOString(), meanRateMmPerHour: Math.round(rate * 100) / 100 });
  }
  return {
    siteNodeId: 'KOUROU',
    sourceId: era5 ? `${era5.sourceId}+storm-stress-test` : 'storm-stress-test',
    provenance: 'Synthetic',
    accumulationIntervalS: 60,
    samples,
  };
}

export function createWorldScenario(datasets: LoadedDatasets, epochIso: string = DEFAULT_EPOCH_ISO): Scenario {
  const groundNodes = nodes();
  const gp = gpCommunicationConstellation(datasets, epochIso);
  if (!gp || gp.satellites.length === 0) throw new Error('The world scenario needs the CelesTrak GP dataset (npm run fetch-data): no real orbits loaded');
  const satellites = [...withFictionalIsl(gp.satellites, epochIso), ...navigationConstellation(epochIso, datasets)];
  const services: ServiceFlow[] = [
    service('SVC-NNO-TM', 'Deep-space station telemetry — New Norcia → ESOC', 'NEWNORCIA', 'ESOC', 512, 1000, 800),
    service('SVC-KOU-TM', 'Launch-range telemetry — Kourou → ESOC', 'KOUROU', 'ESOC', 256, 500, 600),
    service('SVC-MLG-CMD', 'Station commands — ESOC → Malargüe', 'ESOC', 'MALARGUE', 512, 2000, 900),
    service('SVC-SMA-TM', 'Launcher tracking — Santa Maria → ESOC', 'SANTAMARIA', 'ESOC', 256, 1000, 500),
    service('SVC-SVAL-DL', 'Polar downlink notices — SvalSat → GSOC', 'SVALSAT', 'GSOC', 1024, 2000, 600),
    service('SVC-CAT', 'Copernicus catalogue distribution — GSOC → New Norcia', 'GSOC', 'NEWNORCIA', 65_536, 20_000, 30_000, {
      maxQueueMs: 60_000,
      payloadSource: 'copernicus-catalogue',
    }),
    service('SVC-TIME', 'Galileo time-transfer reports — Fucino → ESOC', 'FUCINO', 'ESOC', 128, 1000, 300, {
      noRoutePolicy: 'fail',
      maxQueueMs: 0,
      eligibilityConditionId: 'COND-TIME-ELIGIBLE',
    }),
  ];
  const identityServices = new Map<string, string[]>();
  for (const flow of services) identityServices.set(flow.senderIdentityId, [...(identityServices.get(flow.senderIdentityId) ?? []), flow.id]);
  const precipitation: PrecipitationSeries[] = groundNodes.flatMap((node) => {
    const series = datasets.precipitationBySite.get(node.id);
    if (node.id === 'KOUROU') return [withStormCell(series ?? null, epochIso)];
    return series ? [series] : [];
  });

  return {
    schemaVersion: 1,
    id: 'world-ground-segment-resilience',
    name: 'Global Space Ground Segment — Resilience Exercise (world)',
    description:
      'Real site locations (ESA ESTRACK stations, ESA/DLR operations centres, Telespazio Fucino, KSAT SvalSat) and real OneWeb orbits (CelesTrak GP, SGP4). The network built on them is fictional: roles, equipment, fibre, optical inter-satellite links, services and attacks. Not affiliated with or representative of ESA, DLR, Telespazio, KSAT, OneWeb or IRIS².',
    epochIso,
    durationS: DURATION_S,
    seed: 20261129,
    geometryTickMs: 2000,
    handoverDurationMs: 150,
    handoverHysteresisDb: 3,
    routingEnvelopeBytes: 24,
    cryptoProfile: 'classical',
    modelledCryptoProcessingMs: {
      classical: { protect: 0.15, verify: 0.2 },
      'post-quantum': { protect: 0.6, verify: 0.35 },
      hybrid: { protect: 0.75, verify: 0.55 },
    },
    satellites,
    groundNodes,
    terrestrialLinks: fibre(),
    environment: {
      enabled: true,
      rainHeightKm: 3.0,
      representativeRateFactor: 1.0,
      precipitation,
      cloudLiquidWater: cloudWaterFromDatasets(datasets, groundNodes),
      scintillation: { timePercent: 1, sites: wetRefractivityFromDatasets(datasets).filter((site) => WORLD_SITE_IDS.includes(site.siteNodeId)) },
    },
    timingReceivers: [
      {
        id: 'RX-FUCINO',
        name: 'Galileo timing receiver — Fucino site',
        nodeId: 'FUCINO',
        galileoElevationMaskDeg: 10,
        minimumGalileoSatellites: 4,
        references: [
          {
            id: 'REF-GALILEO',
            name: 'Galileo OS timing',
            kind: 'gnss-galileo',
            priority: 1,
            lockedUncertaintyNs: 30,
            requiresConditionId: 'COND-FUCINO-POWER',
            enabled: true,
          },
          {
            id: 'REF-INDEPENDENT',
            name: 'Independent terrestrial time source',
            kind: 'independent',
            priority: 2,
            lockedUncertaintyNs: 100,
            requiresConditionId: 'COND-FUCINO-POWER',
            enabled: false,
          },
        ],
        oscillator: { name: 'Low-cost TCXO', fractionalFrequencyOffset: 8e-9, agingPerSecond: 1e-12 },
        osnmaEnabled: true,
      },
    ],
    identities: [
      ...WORLD_SITES.map((site) => ({
        id: `id-${site.id.toLowerCase()}`,
        nodeId: site.id,
        status: 'trusted' as const,
        permittedServiceIds: identityServices.get(`id-${site.id.toLowerCase()}`) ?? [],
      })),
      { id: 'id-legacy-terminal', nodeId: 'KOUROU', status: 'revoked', permittedServiceIds: ['SVC-KOU-TM'] },
      { id: 'id-guest-terminal', nodeId: 'KOUROU', status: 'restricted', permittedServiceIds: [] },
    ],
    conditions: [
      { id: 'COND-FUCINO-POWER', name: 'Fucino site power', kind: { type: 'sitePower', siteId: 'site-fucino' } },
      { id: 'COND-TIMING-OK', name: 'Fucino timing ≤ 1 µs', kind: { type: 'timingAcceptable', receiverId: 'RX-FUCINO', maxUncertaintyNs: 1000 } },
      { id: 'COND-FUCINO-TRUSTED', name: 'Fucino identity trusted', kind: { type: 'identityTrusted', identityId: 'id-fucino' } },
      {
        id: 'COND-TIME-ELIGIBLE',
        name: 'Time-transfer service eligible',
        kind: { type: 'composite', allOf: ['COND-TIMING-OK', 'COND-FUCINO-TRUSTED'], anyOf: [] },
      },
      { id: 'COND-ESOC-UP', name: 'ESOC operational', kind: { type: 'nodeOperational', nodeId: 'ESOC' } },
    ],
    services,
    contracts: [
      { serviceId: 'SVC-NNO-TM', minimumSamples: 100, requirements: delivery(800) },
      { serviceId: 'SVC-KOU-TM', minimumSamples: 100, requirements: delivery(600) },
      { serviceId: 'SVC-MLG-CMD', minimumSamples: 50, requirements: [...delivery(900), { kind: 'minDeliveryRatio', minRatio: 0.99 }] },
      { serviceId: 'SVC-SMA-TM', minimumSamples: 100, requirements: delivery(500) },
      { serviceId: 'SVC-SVAL-DL', minimumSamples: 50, requirements: delivery(600) },
      { serviceId: 'SVC-CAT', minimumSamples: 10, requirements: [{ kind: 'minDeliveryRatio', minRatio: 1.0 }, { kind: 'requiredFileIntegrity' }] },
      {
        serviceId: 'SVC-TIME',
        minimumSamples: 100,
        requirements: [
          { kind: 'maxTimingUncertainty', receiverId: 'RX-FUCINO', maxUncertaintyNs: 1000 },
          { kind: 'minDeliveryRatio', minRatio: 0.95 },
          { kind: 'requiredOfficialSatelliteStatus' },
        ],
      },
    ],
    criticalConsumers: [
      {
        id: 'CI-LAUNCH-SAFETY',
        name: 'Launch-range safety telemetry',
        sector: 'transport',
        dependsOnServiceIds: ['SVC-KOU-TM', 'SVC-SMA-TM'],
        requiresAll: true,
        costPerHourEur: null,
      },
      {
        id: 'CI-DEEP-SPACE',
        name: 'Deep-space mission operations',
        sector: 'government',
        dependsOnServiceIds: ['SVC-NNO-TM', 'SVC-MLG-CMD'],
        requiresAll: true,
        costPerHourEur: null,
      },
      {
        id: 'CI-TIME',
        name: 'Galileo time dissemination monitoring',
        sector: 'telecom',
        dependsOnServiceIds: ['SVC-TIME'],
        requiresAll: true,
        costPerHourEur: null,
      },
      {
        id: 'CI-EO',
        name: 'Copernicus emergency-mapping distribution',
        sector: 'emergency',
        dependsOnServiceIds: ['SVC-CAT'],
        requiresAll: true,
        costPerHourEur: null,
      },
    ],
    // The pitch story: a deterministic, scheduled sequence (the same every run, so results are reproducible).
    // The tropical storm over Kourou (T+40–110 s) is not an incident: it is the precipitation series above.
    incidents: [
      fixture('A1-FORGED-SIG', 'Forged signature on deep-space telemetry', 60, 'SVC-NNO-TM', 'invalidSignature'),
      fixture('A1-TAMPER-CMD', 'Tampered command to Malargüe', 75, 'SVC-MLG-CMD', 'tamperedCiphertext'),
      fixture('A1-ROGUE-SVAL', 'Unregistered endpoint impersonates SvalSat', 90, 'SVC-SVAL-DL', 'unknownIdentity'),
      { id: 'A2-RANSOM-REDU', name: 'Ransomware encrypts the Redu gateway', startS: 120, endS: 240, kind: { type: 'groundStationRansomware', nodeId: 'REDU' } },
      { id: 'A2-FIBRE-CUT', name: 'Fibre cut Cebreros ↔ ESOC', startS: 150, endS: 260, kind: { type: 'terrestrialLinkCut', linkId: 'TL-CEBREROS-ESOC' } },
      fixture('A2-REPLAY-NNO', 'Captured deep-space telemetry replayed', 170, 'SVC-NNO-TM', 'replay'),
      fixture('A2-REVOKED-NNO', 'Message signed with a revoked key', 185, 'SVC-NNO-TM', 'revokedIdentity'),
      {
        id: 'A3-KEY-REVOKED',
        name: 'SvalSat key revoked after a suspected compromise',
        startS: 210,
        endS: 300,
        kind: { type: 'credentialRevocation', identityId: 'id-svalsat' },
      },
      {
        id: 'A3-SPOOF',
        name: 'Forged Galileo signals at Fucino',
        startS: 270,
        endS: 390,
        kind: { type: 'gnssSpoofing', receiverId: 'RX-FUCINO', timeErrorRateNsPerS: 20, method: 'forged-data' },
      },
      fixture('A4-TAMPER-KOU', 'Tampered launch telemetry', 330, 'SVC-KOU-TM', 'tamperedCiphertext'),
      fixture('A4-REPLAY-KOU', 'Replayed launch telemetry', 335, 'SVC-KOU-TM', 'replay'),
      fixture('A4-ROGUE-KOU', 'Rogue endpoint impersonates Kourou', 340, 'SVC-KOU-TM', 'unknownIdentity'),
      fixture('A4-REVOKED-KOU', 'Decommissioned Kourou terminal key reused', 345, 'SVC-KOU-TM', 'revokedIdentity'),
      fixture('A4-GUEST-KOU', 'Guest identity tries to send launch telemetry', 350, 'SVC-KOU-TM', 'restrictedIdentity'),
      fixture('A4-SIG-KOU', 'Launch telemetry with a forged signature', 355, 'SVC-KOU-TM', 'invalidSignature'),
      {
        id: 'A5-WIPE',
        name: 'Management-plane breach wipes the Malargüe terminal',
        startS: 420,
        endS: 520,
        kind: { type: 'managementPlaneCompromise', terminalNodeIds: ['MALARGUE'] },
      },
      {
        id: 'A5-DDOS',
        name: 'DDoS flood on the Kiruna gateway',
        startS: 440,
        endS: 540,
        kind: { type: 'trafficFlood', nodeId: 'KIRUNA', offeredLoadBitsPerSecond: 5e9 },
      },
      fixture('A5-TAMPER-CAT', 'Tampered Copernicus catalogue chunk', 465, 'SVC-CAT', 'tamperedCiphertext'),
      {
        id: 'A6-JAM',
        name: 'GNSS jamming around Fucino',
        startS: 480,
        endS: 540,
        kind: { type: 'gnssJamming', latitudeDeg: 41.979, longitudeDeg: 13.6007, radiusKm: 150 },
      },
      {
        id: 'A6-MEACON',
        name: 'Meaconing: authentic Galileo signals re-broadcast with a delay at Fucino',
        startS: 545,
        endS: 600,
        kind: { type: 'gnssSpoofing', receiverId: 'RX-FUCINO', timeErrorRateNsPerS: 30, method: 'meaconing' },
      },
    ],
  };
}

/** Distance helper exported for tests: ECEF metres between two sites. */
export function siteDistanceM(a: WorldSite, b: WorldSite): number {
  const position = (site: WorldSite) => geodeticToEcef({ latitudeDeg: site.latitudeDeg, longitudeDeg: site.longitudeDeg, altitudeM: site.altitudeM });
  return norm(subtract(position(a), position(b)));
}

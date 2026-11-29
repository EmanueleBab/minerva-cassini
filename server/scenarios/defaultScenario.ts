// "European Secure Satellite Connectivity — Resilience Exercise".
// All infrastructure, equipment parameters, constellations and the synthetic
// weather event are fictional and labelled Synthetic. Official datasets
// replace synthetic inputs automatically when present in ./data.

import type {
  CloudWaterSeries,
  EnvironmentConfig,
  GroundRadioInterface,
  PrecipitationSeries,
  Scenario,
  ScenarioGroundNode,
  ScenarioSatellite,
} from '../../shared/domain.ts';
import { gpCommunicationSatellites, type GpConstellationSelection } from '../data/celestrak.ts';
import type { LoadedDatasets } from '../data/datasets.ts';
import { nearestValue } from '../environment/grib1.ts';
import { wetRefractivity } from '../environment/scintillation.ts';
import { greenwichMeanSiderealTimeRad, radToDeg } from '../orbital/frames.ts';
import { walkerDeltaConstellation } from '../orbital/kepler.ts';

// Chosen so every official dataset covers the run: ERA5 hourly time series (latest available day
// when fetched, 2026-11-22; 09–10 UTC is its wettest hour at Turin/GW-A), GSC almanac issued
// 2026-11-17, EPN TORI00ITA day 2026-326, GSC status retrieved 2026-11-28 (within the 7-day
// validity, NAGU windows applied), CelesTrak GP epochs 2026-11-26…28 (≤ 7 days). See DATA_PROVENANCE.md.
export const DEFAULT_EPOCH_ISO = '2026-11-22T09:00:00.000Z';
const DURATION_S = 600;

/**
 * The synthetic constellations are an exercise design fixed relative to the Earth: their
 * node longitudes are those they had at the design epoch. Shifting RAAN by the GMST
 * difference keeps the same Earth-fixed geometry (and therefore the same exercise) for any
 * scenario epoch, so moving the epoch to match official data does not silently redesign it.
 */
const SYNTHETIC_DESIGN_EPOCH_ISO = '2026-11-20T10:00:00.000Z';
function earthFixedRaanOffsetDeg(epochIso: string): number {
  const difference = radToDeg(greenwichMeanSiderealTimeRad(Date.parse(epochIso)) - greenwichMeanSiderealTimeRad(Date.parse(SYNTHETIC_DESIGN_EPOCH_ISO)));
  return ((difference % 360) + 360) % 360;
}

function leoConstellation(epochIso: string): ScenarioSatellite[] {
  const members = walkerDeltaConstellation({
    idPrefix: 'LEO',
    totalSatellites: 60,
    planes: 6,
    phasing: 1,
    altitudeM: 1_200_000,
    inclinationDeg: 55,
    epochIso,
    raanOffsetDeg: earthFixedRaanOffsetDeg(epochIso),
  });
  const perPlane = 10;
  return members.map((member) => {
    const previous = members.find(
      (candidate) => candidate.plane === member.plane && candidate.indexInPlane === (member.indexInPlane + perPlane - 1) % perPlane,
    );
    const next = members.find((candidate) => candidate.plane === member.plane && candidate.indexInPlane === (member.indexInPlane + 1) % perPlane);
    return {
      id: member.id,
      name: `MINERVA-LEO ${member.id.slice(4)}`,
      role: 'communication',
      orbitClass: 'LEO',
      provenance: 'Synthetic',
      sourceId: 'synthetic-leo-walker-60-6-1',
      enabled: true,
      orbit: member.elements,
      bands: [
        { band: 'Ka', eirpDbw: 38, gOverTDbPerK: 4, downlinkSymbolRateBaud: 20e6 },
        { band: 'Ku', eirpDbw: 34, gOverTDbPerK: 2, downlinkSymbolRateBaud: 10e6 },
      ],
      isl: {
        interfaceType: 'optical-1550nm',
        maxRangeKm: 6000,
        capacityBitsPerSecond: 10e9,
        neighbourSatelliteIds: [previous?.id, next?.id].filter((id): id is string => id !== undefined),
      },
    };
  });
}

function meoConstellation(epochIso: string): ScenarioSatellite[] {
  return walkerDeltaConstellation({
    idPrefix: 'MEO',
    totalSatellites: 6,
    planes: 1,
    phasing: 0,
    altitudeM: 8_062_000,
    inclinationDeg: 0,
    epochIso,
    raanOffsetDeg: earthFixedRaanOffsetDeg(epochIso),
  }).map((member) => ({
    id: member.id,
    name: `MINERVA-MEO ${member.id.slice(4)}`,
    role: 'communication',
    orbitClass: 'MEO',
    provenance: 'Synthetic',
    sourceId: 'synthetic-meo-equatorial-6',
    enabled: true,
    orbit: member.elements,
    bands: [{ band: 'Ka', eirpDbw: 48, gOverTDbPerK: 14, downlinkSymbolRateBaud: 20e6 }],
    isl: null,
  }));
}

export function navigationConstellation(epochIso: string, datasets: LoadedDatasets): ScenarioSatellite[] {
  if (datasets.galileoAlmanac) {
    return datasets.galileoAlmanac.almanacs.map((almanac) => ({
      id: `GAL-E${String(almanac.svid).padStart(2, '0')}`,
      name: `Galileo E${String(almanac.svid).padStart(2, '0')}`,
      role: 'navigation',
      orbitClass: 'MEO',
      provenance: 'Official',
      sourceId: 'galileo-almanac',
      enabled: true,
      orbit: almanac,
      bands: [],
      isl: null,
    }));
  }
  // Nominal Galileo design geometry (Walker 24/3/1, 29 600 km, 56°): NOT an almanac.
  return walkerDeltaConstellation({
    idPrefix: 'GALNOM',
    totalSatellites: 24,
    planes: 3,
    phasing: 1,
    altitudeM: 29_600_000 - 6_378_137,
    inclinationDeg: 56,
    epochIso,
    raanOffsetDeg: earthFixedRaanOffsetDeg(epochIso),
  }).map((member, index) => ({
    id: `GALNOM-${String(index + 1).padStart(2, '0')}`,
    name: `Nominal Galileo slot ${index + 1}`,
    role: 'navigation',
    orbitClass: 'MEO',
    provenance: 'Synthetic',
    sourceId: 'synthetic-galileo-nominal-walker',
    enabled: true,
    orbit: member.elements,
    bands: [],
    isl: null,
  }));
}

function kaInterface(id: string, overrides: Partial<GroundRadioInterface> = {}): GroundRadioInterface {
  return {
    id,
    band: 'Ka',
    eirpDbw: 42,
    gOverTDbPerK: 12,
    uplinkSymbolRateBaud: 0.5e6,
    adaptation: 'ACM',
    ccmModcodId: null,
    elevationMaskDeg: 15,
    enabled: true,
    antennaDiameterM: 0.75, // fictional user-terminal dish
    ...overrides,
  };
}

// Station heights (above the EGM2008 geoid) = Copernicus DEM GLO-30 ground height at the site
// (UT-TURIN 253 m, GW-A 258 m, GW-B 13 m; data/copernicus/dem-*.xyz, retrieved 2026-11-28) + a
// fictional 10 m antenna mast. Fixed here so the scenario is identical with or without the DEM loaded.
function groundNodes(): ScenarioGroundNode[] {
  return [
    {
      id: 'UT-TURIN',
      name: 'User terminal — Turin',
      kind: 'userTerminal',
      siteId: 'site-turin',
      position: { latitudeDeg: 45.0703, longitudeDeg: 7.6869, altitudeM: 263 },
      enabled: true,
      antennaCount: 1,
      interfaces: [
        kaInterface('UT-TURIN/ka'),
        {
          id: 'UT-TURIN/ku',
          band: 'Ku',
          eirpDbw: 40,
          gOverTDbPerK: 10,
          uplinkSymbolRateBaud: 0.5e6,
          adaptation: 'ACM',
          ccmModcodId: null,
          elevationMaskDeg: 15,
          enabled: false,
          antennaDiameterM: 0.75,
        },
      ],
      topologyPosition: { x: 80, y: 260 },
    },
    {
      id: 'GW-A',
      name: 'Gateway A — Piedmont',
      kind: 'gateway',
      siteId: 'site-gw-a',
      position: { latitudeDeg: 44.92, longitudeDeg: 7.95, altitudeM: 268 },
      enabled: true,
      antennaCount: 3,
      interfaces: [kaInterface('GW-A/ka', { eirpDbw: 60, gOverTDbPerK: 14, uplinkSymbolRateBaud: 20e6, elevationMaskDeg: 10, antennaDiameterM: 3.7 })],
      topologyPosition: { x: 560, y: 120 },
    },
    {
      id: 'GW-B',
      name: 'Gateway B — Sardinia',
      kind: 'gateway',
      siteId: 'site-gw-b',
      position: { latitudeDeg: 39.3, longitudeDeg: 9.0, altitudeM: 23 },
      enabled: true,
      antennaCount: 3,
      interfaces: [kaInterface('GW-B/ka', { eirpDbw: 60, gOverTDbPerK: 14, uplinkSymbolRateBaud: 20e6, elevationMaskDeg: 10, antennaDiameterM: 3.7 })],
      topologyPosition: { x: 560, y: 400 },
    },
    {
      id: 'SRV-MILAN',
      name: 'Application server — Milan',
      kind: 'server',
      siteId: 'site-milan',
      position: { latitudeDeg: 45.46, longitudeDeg: 9.19, altitudeM: 120 },
      enabled: true,
      antennaCount: 0,
      interfaces: [],
      topologyPosition: { x: 820, y: 260 },
    },
  ];
}

/** Synthetic rain cell (1-minute means) crossing GW-A, then the Turin terminal site. */
export function syntheticPrecipitation(epochIso: string): PrecipitationSeries[] {
  const epochMs = Date.parse(epochIso);
  const cell = (siteNodeId: string, startS: number, peakMmPerHour: number, durationS: number): PrecipitationSeries => {
    const samples = [];
    for (let minute = 0; minute * 60 < DURATION_S + 60; minute++) {
      const centreS = minute * 60 - 30;
      const phase = (centreS - startS) / durationS;
      const rate = phase >= 0 && phase <= 1 ? peakMmPerHour * Math.sin(Math.PI * phase) : 0;
      samples.push({ timeIso: new Date(epochMs + minute * 60_000).toISOString(), meanRateMmPerHour: Math.round(rate * 10) / 10 });
    }
    return { siteNodeId, sourceId: 'synthetic-rain-cell', provenance: 'Synthetic', accumulationIntervalS: 60, samples };
  };
  return [cell('GW-A', 90, 55, 240), cell('UT-TURIN', 240, 50, 240), cell('GW-B', 0, 0, 1)];
}

/** P.453 N_wet per site from the mean ERA5 2 m temperature and dewpoint over the fetched window. */
export function wetRefractivityFromDatasets(datasets: LoadedDatasets): EnvironmentConfig['scintillation']['sites'] {
  return [...datasets.surfaceBySite].map(([siteNodeId, samples]) => {
    const values = samples.map((sample) => wetRefractivity(sample.temperatureK, sample.dewpointK));
    return {
      siteNodeId,
      wetRefractivity: values.reduce((sum, value) => sum + value, 0) / values.length,
      sourceId: `copernicus-era5-surface-${siteNodeId}`,
      provenance: 'Official' as const,
    };
  });
}

/** ERA5 cloud liquid water at the grid point nearest to each radio site (only real data; never synthetic). */
export function cloudWaterFromDatasets(datasets: LoadedDatasets, nodes: ScenarioGroundNode[]): CloudWaterSeries[] {
  const series: CloudWaterSeries[] = [];
  for (const node of nodes) {
    const messages = datasets.cloudGribBySite.get(node.id);
    if (!messages) continue;
    const samples = messages
      .filter((message) => message.parameter === 78)
      .map((message) => ({
        timeIso: new Date(message.timeMs).toISOString(),
        value: nearestValue(message, node.position.latitudeDeg, node.position.longitudeDeg),
      }))
      .filter((sample): sample is { timeIso: string; value: number } => sample.value !== null)
      .map((sample) => ({ timeIso: sample.timeIso, liquidWaterKgPerM2: Math.max(0, sample.value) }))
      .sort((a, b) => a.timeIso.localeCompare(b.timeIso));
    if (samples.length > 0) series.push({ siteNodeId: node.id, sourceId: `copernicus-era5-cloud-${node.id}`, provenance: 'Official', samples });
  }
  return series;
}

export function createDefaultScenario(datasets: LoadedDatasets, epochIso: string = DEFAULT_EPOCH_ISO): Scenario {
  const precipitation = syntheticPrecipitation(epochIso).map((series) => datasets.precipitationBySite.get(series.siteNodeId) ?? series);
  const nodes = groundNodes();
  return {
    schemaVersion: 1,
    id: 'eu-secure-satcom-resilience',
    name: 'European Secure Satellite Connectivity — Resilience Exercise',
    description:
      'Fictional IRIS²-inspired multi-orbit network centred on Turin. Not affiliated with, and not representative of, any real IRIS² system. Communication constellations, equipment and the default rain cell are synthetic.',
    epochIso,
    durationS: DURATION_S,
    seed: 20261120,
    geometryTickMs: 1000,
    handoverDurationMs: 150,
    handoverHysteresisDb: 3,
    routingEnvelopeBytes: 24,
    cryptoProfile: 'classical',
    // Captured once from `npm run assess -- --benchmark` on the development machine; kept as explicit
    // parameters so comparisons are reproducible across machines (see docs/MODEL_ASSUMPTIONS.md).
    // hybrid = classical + post-quantum operations in sequence (sum of the two profiles).
    modelledCryptoProcessingMs: {
      classical: { protect: 0.15, verify: 0.2 },
      'post-quantum': { protect: 0.6, verify: 0.35 },
      hybrid: { protect: 0.75, verify: 0.55 },
    },
    satellites: [...leoConstellation(epochIso), ...meoConstellation(epochIso), ...navigationConstellation(epochIso, datasets)],
    groundNodes: nodes,
    terrestrialLinks: [
      {
        id: 'TL-GWA-SRV',
        name: 'Backhaul GW-A ↔ Milan (fibre)',
        nodeAId: 'GW-A',
        nodeBId: 'SRV-MILAN',
        capacityBitsPerSecond: 10e9,
        lengthKm: 160,
        enabled: true,
      },
      {
        id: 'TL-GWB-SRV',
        name: 'Backhaul GW-B ↔ Milan (fibre + submarine)',
        nodeAId: 'GW-B',
        nodeBId: 'SRV-MILAN',
        capacityBitsPerSecond: 10e9,
        lengthKm: 950,
        enabled: true,
      },
    ],
    environment: {
      enabled: true,
      rainHeightKm: 3.0,
      representativeRateFactor: 1.0,
      precipitation,
      cloudLiquidWater: cloudWaterFromDatasets(datasets, nodes),
      scintillation: { timePercent: 1, sites: wetRefractivityFromDatasets(datasets) },
    },
    timingReceivers: [
      {
        id: 'RX-TURIN',
        name: 'Galileo timing receiver — Turin site',
        nodeId: 'UT-TURIN',
        galileoElevationMaskDeg: 10,
        minimumGalileoSatellites: 4,
        references: [
          {
            id: 'REF-GALILEO',
            name: 'Galileo OS timing',
            kind: 'gnss-galileo',
            priority: 1,
            lockedUncertaintyNs: 30,
            requiresConditionId: 'COND-TURIN-POWER',
            enabled: true,
          },
          {
            id: 'REF-INDEPENDENT',
            name: 'Independent terrestrial time source',
            kind: 'independent',
            priority: 2,
            lockedUncertaintyNs: 100,
            requiresConditionId: 'COND-TURIN-POWER',
            enabled: false,
          },
        ],
        oscillator: { name: 'Low-cost TCXO', fractionalFrequencyOffset: 8e-9, agingPerSecond: 1e-12 },
        osnmaEnabled: false,
      },
    ],
    identities: [
      { id: 'id-ut-turin', nodeId: 'UT-TURIN', status: 'trusted', permittedServiceIds: ['SVC-TELEMETRY', 'SVC-SYNC'] },
      { id: 'id-srv-milan', nodeId: 'SRV-MILAN', status: 'trusted', permittedServiceIds: ['SVC-COMMAND', 'SVC-BULK'] },
      { id: 'id-legacy-terminal', nodeId: 'UT-TURIN', status: 'revoked', permittedServiceIds: ['SVC-TELEMETRY'] },
      { id: 'id-guest-terminal', nodeId: 'UT-TURIN', status: 'restricted', permittedServiceIds: [] },
    ],
    conditions: [
      { id: 'COND-GWA-UP', name: 'Gateway A operational', kind: { type: 'nodeOperational', nodeId: 'GW-A' } },
      { id: 'COND-GWB-UP', name: 'Gateway B operational', kind: { type: 'nodeOperational', nodeId: 'GW-B' } },
      { id: 'COND-BACKHAUL-A', name: 'Backhaul A up', kind: { type: 'terrestrialLinkUp', linkId: 'TL-GWA-SRV' } },
      { id: 'COND-BACKHAUL-B', name: 'Backhaul B up', kind: { type: 'terrestrialLinkUp', linkId: 'TL-GWB-SRV' } },
      { id: 'COND-PATH-A', name: 'Ground path via A', kind: { type: 'composite', allOf: ['COND-GWA-UP', 'COND-BACKHAUL-A'], anyOf: [] } },
      { id: 'COND-PATH-B', name: 'Ground path via B', kind: { type: 'composite', allOf: ['COND-GWB-UP', 'COND-BACKHAUL-B'], anyOf: [] } },
      { id: 'COND-GROUND-SEGMENT', name: 'At least one gateway path', kind: { type: 'composite', allOf: [], anyOf: [['COND-PATH-A', 'COND-PATH-B']] } },
      { id: 'COND-TURIN-POWER', name: 'Turin site power', kind: { type: 'sitePower', siteId: 'site-turin' } },
      { id: 'COND-GNSS-CHAIN', name: 'GNSS timing chain', kind: { type: 'composite', allOf: ['COND-TURIN-POWER'], anyOf: [] } },
      { id: 'COND-BACKUP-CHAIN', name: 'Backup timing chain', kind: { type: 'composite', allOf: ['COND-TURIN-POWER'], anyOf: [] } },
      {
        id: 'COND-TIMING-REDUNDANCY',
        name: 'Timing source redundancy',
        kind: { type: 'composite', allOf: [], anyOf: [['COND-GNSS-CHAIN', 'COND-BACKUP-CHAIN']] },
      },
      { id: 'COND-TIMING-OK', name: 'Turin timing ≤ 1 µs', kind: { type: 'timingAcceptable', receiverId: 'RX-TURIN', maxUncertaintyNs: 1000 } },
      { id: 'COND-UT-TRUSTED', name: 'Terminal identity trusted', kind: { type: 'identityTrusted', identityId: 'id-ut-turin' } },
      {
        id: 'COND-SYNC-ELIGIBLE',
        name: 'Synchronisation service eligible',
        kind: { type: 'composite', allOf: ['COND-TIMING-OK', 'COND-UT-TRUSTED', 'COND-GROUND-SEGMENT'], anyOf: [] },
      },
    ],
    services: [
      {
        id: 'SVC-TELEMETRY',
        name: 'Mission telemetry',
        sourceNodeId: 'UT-TURIN',
        destinationNodeId: 'SRV-MILAN',
        senderIdentityId: 'id-ut-turin',
        recipientIdentityId: 'id-srv-milan',
        payloadBytes: 256,
        intervalMs: 200,
        startS: 1,
        endS: DURATION_S,
        deadlineMs: 250,
        noRoutePolicy: 'fail',
        maxQueueMs: 0,
        eligibilityConditionId: null,
      },
      {
        id: 'SVC-COMMAND',
        name: 'Protected control messages',
        sourceNodeId: 'SRV-MILAN',
        destinationNodeId: 'UT-TURIN',
        senderIdentityId: 'id-srv-milan',
        recipientIdentityId: 'id-ut-turin',
        payloadBytes: 512,
        intervalMs: 1000,
        startS: 2,
        endS: DURATION_S,
        deadlineMs: 500,
        noRoutePolicy: 'queue',
        maxQueueMs: 5000,
        eligibilityConditionId: null,
      },
      {
        id: 'SVC-SYNC',
        name: 'Timing-dependent synchronisation reports',
        sourceNodeId: 'UT-TURIN',
        destinationNodeId: 'SRV-MILAN',
        senderIdentityId: 'id-ut-turin',
        recipientIdentityId: 'id-srv-milan',
        payloadBytes: 128,
        intervalMs: 1000,
        startS: 3,
        endS: DURATION_S,
        deadlineMs: 300,
        noRoutePolicy: 'fail',
        maxQueueMs: 0,
        eligibilityConditionId: 'COND-SYNC-ELIGIBLE',
      },
      {
        id: 'SVC-BULK',
        name: 'Earth-observation product transfer',
        sourceNodeId: 'SRV-MILAN',
        destinationNodeId: 'UT-TURIN',
        senderIdentityId: 'id-srv-milan',
        recipientIdentityId: 'id-ut-turin',
        payloadBytes: 65_536,
        intervalMs: 30_000,
        startS: 5,
        endS: DURATION_S,
        deadlineMs: 30_000,
        noRoutePolicy: 'queue',
        maxQueueMs: 60_000,
        eligibilityConditionId: null,
        payloadSource: 'copernicus-catalogue',
      },
    ],
    contracts: [
      {
        serviceId: 'SVC-TELEMETRY',
        minimumSamples: 100,
        requirements: [
          { kind: 'maxDeliveryDelay', maxDelayMs: 250, minOnTimeRatio: 0.95 },
          { kind: 'minDeliveryRatio', minRatio: 0.95 },
          { kind: 'minCommunicationAvailability', minRatio: 0.95 },
          { kind: 'minCapacity', minBitsPerSecond: 100_000 },
          { kind: 'requiredAuthentication' },
          { kind: 'requiredTerrainEvidence' },
        ],
      },
      {
        serviceId: 'SVC-COMMAND',
        minimumSamples: 100,
        requirements: [
          { kind: 'maxDeliveryDelay', maxDelayMs: 500, minOnTimeRatio: 0.95 },
          { kind: 'minDeliveryRatio', minRatio: 0.99 },
          { kind: 'requiredAuthentication' },
        ],
      },
      {
        serviceId: 'SVC-SYNC',
        minimumSamples: 100,
        requirements: [
          { kind: 'maxTimingUncertainty', receiverId: 'RX-TURIN', maxUncertaintyNs: 1000 },
          { kind: 'minDeliveryRatio', minRatio: 0.95 },
          { kind: 'maxDeliveryDelay', maxDelayMs: 300, minOnTimeRatio: 0.95 },
          { kind: 'requiredOfficialSatelliteStatus' },
        ],
      },
      {
        serviceId: 'SVC-BULK',
        minimumSamples: 10,
        requirements: [
          { kind: 'minDeliveryRatio', minRatio: 1.0 },
          { kind: 'requiredCryptoProfile', profile: 'post-quantum' },
          { kind: 'requiredFileIntegrity' },
        ],
      },
    ],
    // Fictional downstream functions (KA-SAT showed satcom outages cascading into wind-farm control).
    // No downtime costs are assumed: costPerHourEur is left for the user to supply.
    criticalConsumers: [
      {
        id: 'CI-WIND-CONTROL',
        name: 'Wind-farm remote monitoring & control',
        sector: 'energy',
        dependsOnServiceIds: ['SVC-TELEMETRY', 'SVC-COMMAND'],
        requiresAll: true,
        costPerHourEur: null,
      },
      {
        id: 'CI-SUBSTATION-SYNC',
        name: 'Substation time synchronisation',
        sector: 'energy',
        dependsOnServiceIds: ['SVC-SYNC'],
        requiresAll: true,
        costPerHourEur: null,
      },
      {
        id: 'CI-EMERGENCY-MAPPING',
        name: 'Civil-protection emergency mapping',
        sector: 'emergency',
        dependsOnServiceIds: ['SVC-BULK'],
        requiresAll: true,
        costPerHourEur: null,
      },
    ],
    incidents: [
      {
        id: 'INC-RX-DEGRADATION',
        name: 'Synthetic receiver degradation at Turin (10 satellites suppressed)',
        startS: 300,
        endS: 480,
        kind: { type: 'receiverDegradation', receiverId: 'RX-TURIN', suppressedSatelliteCount: 10 },
      },
      {
        id: 'INC-FIX-TAMPER',
        name: 'Fixture: modified ciphertext',
        startS: 420,
        endS: null,
        kind: { type: 'protectedMessageFixture', serviceId: 'SVC-TELEMETRY', fixture: 'tamperedCiphertext' },
      },
      {
        id: 'INC-FIX-REPLAY',
        name: 'Fixture: replayed message',
        startS: 425,
        endS: null,
        kind: { type: 'protectedMessageFixture', serviceId: 'SVC-TELEMETRY', fixture: 'replay' },
      },
      {
        id: 'INC-FIX-UNKNOWN',
        name: 'Fixture: unregistered endpoint',
        startS: 430,
        endS: null,
        kind: { type: 'protectedMessageFixture', serviceId: 'SVC-TELEMETRY', fixture: 'unknownIdentity' },
      },
      {
        id: 'INC-FIX-SIGNATURE',
        name: 'Fixture: invalid signature',
        startS: 435,
        endS: null,
        kind: { type: 'protectedMessageFixture', serviceId: 'SVC-TELEMETRY', fixture: 'invalidSignature' },
      },
      {
        id: 'INC-FIX-REVOKED',
        name: 'Fixture: revoked credentials',
        startS: 440,
        endS: null,
        kind: { type: 'protectedMessageFixture', serviceId: 'SVC-TELEMETRY', fixture: 'revokedIdentity' },
      },
      {
        id: 'INC-FIX-RESTRICTED',
        name: 'Fixture: restricted identity',
        startS: 445,
        endS: null,
        kind: { type: 'protectedMessageFixture', serviceId: 'SVC-TELEMETRY', fixture: 'restrictedIdentity' },
      },
      { id: 'INC-GWA-OUTAGE', name: 'Gateway A outage', startS: 500, endS: 560, kind: { type: 'gatewayOutage', nodeId: 'GW-A' } },
      {
        id: 'INC-GNSS-SPOOF',
        name: 'Synthetic GNSS spoofing at Turin (time dragged 25 ns/s)',
        startS: 520,
        endS: 590,
        kind: { type: 'gnssSpoofing', receiverId: 'RX-TURIN', timeErrorRateNsPerS: 25 },
      },
    ],
  };
}

export type CommunicationConstellationSource = 'synthetic' | 'celestrak-gp';

/**
 * Communication satellites from the imported CelesTrak GP data (operational
 * 1 100–1 300 km shell, element sets within 7 days of the epoch), with the
 * fictional MINERVA payload template. null when no GP dataset is loaded.
 */
export function gpCommunicationConstellation(datasets: LoadedDatasets, epochIso: string = DEFAULT_EPOCH_ISO): GpConstellationSelection | null {
  if (!datasets.gp) return null;
  return gpCommunicationSatellites(datasets.gp, `celestrak-gp:${datasets.gp.fileName}`, {
    minAltitudeKm: 1100,
    maxAltitudeKm: 1300,
    maxElementAgeDays: 7,
    scenarioEpochMs: Date.parse(epochIso),
  });
}

/** Replaces every communication satellite of `scenario` with the selected source. */
export function withCommunicationConstellation(scenario: Scenario, source: CommunicationConstellationSource, datasets: LoadedDatasets): Scenario {
  const navigation = scenario.satellites.filter((satellite) => satellite.role === 'navigation');
  if (source === 'synthetic') {
    return { ...scenario, satellites: [...leoConstellation(scenario.epochIso), ...meoConstellation(scenario.epochIso), ...navigation] };
  }
  const selection = gpCommunicationConstellation(datasets, scenario.epochIso);
  if (!selection || selection.satellites.length === 0) throw new Error('No CelesTrak GP dataset with usable element sets is loaded');
  return { ...scenario, satellites: [...selection.satellites, ...navigation] };
}

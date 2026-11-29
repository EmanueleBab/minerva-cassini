// Runtime validation (zod) for untrusted input: project files and API bodies.
// The schema mirrors shared/domain.ts; `satisfies` checks keep them in sync.

import { z } from 'zod';
import type { FixtureKind, IncidentKind, Scenario } from './domain.ts';

const provenance = z.enum(['Official', 'Recorded', 'Calculated', 'Modelled', 'Synthetic', 'Unknown']);
const band = z.enum(['Ka', 'Ku']);
const finite = z.number().finite();
const position = z.object({ latitudeDeg: finite.min(-90).max(90), longitudeDeg: finite.min(-180).max(180), altitudeM: finite });

const keplerian = z.object({
  kind: z.literal('keplerian'),
  epochIso: z.string().datetime(),
  semiMajorAxisM: finite.positive(),
  eccentricity: finite.min(0).max(0.99),
  inclinationDeg: finite.min(0).max(180),
  raanDeg: finite,
  argumentOfPerigeeDeg: finite,
  meanAnomalyDeg: finite,
  applyJ2: z.boolean(),
});

const almanac = z.object({
  kind: z.literal('galileo-almanac'),
  svid: z.number().int().min(1).max(36),
  deltaSqrtSemiMajorAxisSqrtM: finite,
  eccentricity: finite.min(0).max(0.1),
  deltaInclinationSemicircles: finite,
  rightAscensionSemicircles: finite,
  rateOfRightAscensionSemicirclesPerS: finite,
  argumentOfPerigeeSemicircles: finite,
  meanAnomalySemicircles: finite,
  referenceTimeS: finite,
  referenceWeekModulo4: z.number().int().min(0).max(3),
  e1bHealthStatus: finite.nullable(),
});

const sgp4Omm = z.object({
  kind: z.literal('sgp4-omm'),
  objectName: z.string().max(64),
  objectId: z.string().max(32),
  noradCatalogNumber: z.number().int().min(1).max(999_999_999),
  epochIso: z.string().datetime(),
  meanMotionRevPerDay: finite.positive().max(20),
  eccentricity: finite.min(0).max(0.99),
  inclinationDeg: finite.min(0).max(180),
  raanDeg: finite,
  argumentOfPericenterDeg: finite,
  meanAnomalyDeg: finite,
  bstarPerEarthRadius: finite,
  meanMotionDotRevPerDay2: finite,
  meanMotionDdotRevPerDay3: finite,
  elementSetNumber: z.number().int(),
  revolutionAtEpoch: z.number().int().min(0),
});

export const satelliteSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().max(128),
  role: z.enum(['communication', 'navigation']),
  orbitClass: z.enum(['LEO', 'MEO', 'GEO']),
  provenance,
  sourceId: z.string(),
  enabled: z.boolean(),
  orbit: z.discriminatedUnion('kind', [keplerian, almanac, sgp4Omm]),
  bands: z.array(z.object({ band, eirpDbw: finite, gOverTDbPerK: finite, downlinkSymbolRateBaud: finite.positive() })),
  isl: z
    .object({
      interfaceType: z.enum(['optical-1550nm', 'rf-ka-isl']),
      maxRangeKm: finite.positive(),
      capacityBitsPerSecond: finite.positive(),
      neighbourSatelliteIds: z.array(z.string()),
    })
    .nullable(),
});

const radio = z.object({
  id: z.string(),
  band,
  eirpDbw: finite,
  gOverTDbPerK: finite,
  uplinkSymbolRateBaud: finite.positive(),
  adaptation: z.enum(['ACM', 'CCM']),
  ccmModcodId: z.string().nullable(),
  elevationMaskDeg: finite.min(0).max(90),
  enabled: z.boolean(),
  antennaDiameterM: finite.positive().max(50),
});

const conditionKind = z.discriminatedUnion('type', [
  z.object({ type: z.literal('nodeOperational'), nodeId: z.string() }),
  z.object({ type: z.literal('terrestrialLinkUp'), linkId: z.string() }),
  z.object({ type: z.literal('timingAcceptable'), receiverId: z.string(), maxUncertaintyNs: finite.positive() }),
  z.object({ type: z.literal('identityTrusted'), identityId: z.string() }),
  z.object({ type: z.literal('sitePower'), siteId: z.string() }),
  z.object({ type: z.literal('composite'), allOf: z.array(z.string()), anyOf: z.array(z.array(z.string())) }),
]);

export const fixtureSchema = z.enum([
  'tamperedCiphertext',
  'invalidSignature',
  'replay',
  'unknownIdentity',
  'revokedIdentity',
  'restrictedIdentity',
]) satisfies z.ZodType<FixtureKind>;

export const incidentKindSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('gatewayOutage'), nodeId: z.string() }),
  z.object({ type: z.literal('satelliteFailure'), satelliteId: z.string() }),
  z.object({ type: z.literal('terrestrialLinkCut'), linkId: z.string() }),
  z.object({ type: z.literal('receiverDegradation'), receiverId: z.string(), suppressedSatelliteCount: z.number().int().min(0).max(40) }),
  z.object({ type: z.literal('timingReferenceLoss'), receiverId: z.string(), referenceId: z.string() }),
  z.object({ type: z.literal('sitePowerLoss'), siteId: z.string() }),
  z.object({ type: z.literal('credentialRevocation'), identityId: z.string() }),
  z.object({ type: z.literal('protectedMessageFixture'), serviceId: z.string(), fixture: fixtureSchema }),
  z.object({ type: z.literal('trafficFlood'), nodeId: z.string(), offeredLoadBitsPerSecond: finite.positive().max(1e12) }),
  z.object({ type: z.literal('groundStationRansomware'), nodeId: z.string(), remainingCapacityFraction: finite.min(0).max(0.99).optional() }),
  z.object({
    type: z.literal('managementPlaneCompromise'),
    terminalNodeIds: z.array(z.string()).min(1).max(1000),
    fractionWiped: finite.gt(0).max(1).optional(),
  }),
  z.object({
    type: z.literal('gnssJamming'),
    latitudeDeg: finite.min(-90).max(90),
    longitudeDeg: finite.min(-180).max(180),
    radiusKm: finite.positive().max(2000),
  }),
  z.object({
    type: z.literal('gnssSpoofing'),
    receiverId: z.string(),
    timeErrorRateNsPerS: finite.positive().max(1e6),
    method: z.enum(['forged-data', 'meaconing']).optional(),
  }),
]) satisfies z.ZodType<IncidentKind>;

const requirement = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('maxDeliveryDelay'), maxDelayMs: finite.positive(), minOnTimeRatio: finite.min(0).max(1) }),
  z.object({ kind: z.literal('minDeliveryRatio'), minRatio: finite.min(0).max(1) }),
  z.object({ kind: z.literal('minCommunicationAvailability'), minRatio: finite.min(0).max(1) }),
  z.object({ kind: z.literal('maxTimingUncertainty'), receiverId: z.string(), maxUncertaintyNs: finite.positive() }),
  z.object({ kind: z.literal('minCapacity'), minBitsPerSecond: finite.positive() }),
  z.object({ kind: z.literal('requiredAuthentication') }),
  z.object({ kind: z.literal('requiredCryptoProfile'), profile: z.enum(['classical', 'post-quantum', 'hybrid']) }),
  z.object({ kind: z.literal('requiredOfficialSatelliteStatus') }),
  z.object({ kind: z.literal('requiredTerrainEvidence') }),
  z.object({ kind: z.literal('requiredFileIntegrity') }),
]);

export const groundNodeSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['userTerminal', 'gateway', 'server']),
  siteId: z.string(),
  position,
  enabled: z.boolean(),
  antennaCount: z.number().int().min(0).max(16),
  interfaces: z.array(radio),
  topologyPosition: z.object({ x: finite, y: finite }),
});

export const terrestrialLinkSchema = z.object({
  id: z.string(),
  name: z.string(),
  nodeAId: z.string(),
  nodeBId: z.string(),
  capacityBitsPerSecond: finite.positive(),
  lengthKm: finite.positive(),
  enabled: z.boolean(),
});

export const serviceSchema = z.object({
  id: z.string(),
  name: z.string(),
  sourceNodeId: z.string(),
  destinationNodeId: z.string(),
  senderIdentityId: z.string(),
  recipientIdentityId: z.string(),
  payloadBytes: z.number().int().min(1).max(10_000_000),
  intervalMs: z.number().int().min(10),
  startS: finite.min(0),
  endS: finite.min(0),
  deadlineMs: finite.positive(),
  noRoutePolicy: z.enum(['queue', 'fail']),
  maxQueueMs: finite.min(0),
  eligibilityConditionId: z.string().nullable(),
  payloadSource: z.literal('copernicus-catalogue').optional(),
});

export const contractSchema = z.object({ serviceId: z.string(), minimumSamples: z.number().int().min(0), requirements: z.array(requirement) });

export const criticalConsumerSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().max(200),
  sector: z.enum(['energy', 'telecom', 'transport', 'finance', 'emergency', 'government', 'other']),
  dependsOnServiceIds: z.array(z.string()).min(1),
  requiresAll: z.boolean(),
  costPerHourEur: finite.min(0).nullable(),
});

export const scenarioSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string(),
  name: z.string(),
  description: z.string(),
  epochIso: z.string().datetime(),
  durationS: z.number().int().min(10).max(86_400),
  seed: z.number().int(),
  geometryTickMs: z.number().int().min(100).max(60_000),
  handoverDurationMs: finite.min(0),
  handoverHysteresisDb: finite.min(0),
  routingEnvelopeBytes: z.number().int().min(0),
  cryptoProfile: z.enum(['classical', 'post-quantum', 'hybrid']),
  modelledCryptoProcessingMs: z.object({
    classical: z.object({ protect: finite.min(0), verify: finite.min(0) }),
    'post-quantum': z.object({ protect: finite.min(0), verify: finite.min(0) }),
    hybrid: z.object({ protect: finite.min(0), verify: finite.min(0) }),
  }),
  satellites: z.array(satelliteSchema),
  groundNodes: z.array(groundNodeSchema),
  terrestrialLinks: z.array(terrestrialLinkSchema),
  environment: z.object({
    enabled: z.boolean(),
    rainHeightKm: finite.positive(),
    representativeRateFactor: finite.positive(),
    precipitation: z.array(
      z.object({
        siteNodeId: z.string(),
        sourceId: z.string(),
        provenance,
        accumulationIntervalS: z.number().int().positive(),
        samples: z.array(z.object({ timeIso: z.string().datetime(), meanRateMmPerHour: finite.min(0) })),
      }),
    ),
    cloudLiquidWater: z.array(
      z.object({
        siteNodeId: z.string(),
        sourceId: z.string(),
        provenance,
        samples: z.array(z.object({ timeIso: z.string().datetime(), liquidWaterKgPerM2: finite.min(0) })),
      }),
    ),
    scintillation: z.object({
      timePercent: finite.gt(0.01).max(50),
      sites: z.array(z.object({ siteNodeId: z.string(), wetRefractivity: finite.min(0).max(500), sourceId: z.string(), provenance })),
    }),
  }),
  timingReceivers: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      nodeId: z.string(),
      galileoElevationMaskDeg: finite,
      minimumGalileoSatellites: z.number().int().min(1),
      references: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          kind: z.enum(['gnss-galileo', 'network', 'independent']),
          priority: z.number().int(),
          lockedUncertaintyNs: finite.min(0),
          requiresConditionId: z.string().nullable(),
          enabled: z.boolean(),
        }),
      ),
      oscillator: z.object({ name: z.string(), fractionalFrequencyOffset: finite, agingPerSecond: finite }),
      osnmaEnabled: z.boolean(),
    }),
  ),
  identities: z.array(
    z.object({ id: z.string(), nodeId: z.string(), status: z.enum(['trusted', 'restricted', 'revoked']), permittedServiceIds: z.array(z.string()) }),
  ),
  conditions: z.array(z.object({ id: z.string(), name: z.string(), kind: conditionKind })),
  services: z.array(serviceSchema),
  contracts: z.array(contractSchema),
  incidents: z.array(z.object({ id: z.string(), name: z.string(), startS: finite.min(0), endS: finite.min(0).nullable(), kind: incidentKindSchema })),
  criticalConsumers: z.array(criticalConsumerSchema),
}) satisfies z.ZodType<Scenario>;

export const projectFileSchema = z.object({
  format: z.literal('minerva-project'),
  formatVersion: z.literal(1),
  savedAtIso: z.string(),
  scenario: scenarioSchema,
});

export const controlSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('run') }),
  z.object({ action: z.literal('pause') }),
  z.object({ action: z.literal('step') }),
  z.object({ action: z.literal('next-hop'), messageId: z.string() }),
  z.object({ action: z.literal('next-packet') }),
  z.object({ action: z.literal('reset') }),
  z.object({ action: z.literal('speed'), speed: z.number().min(0.1).max(200) }),
  z.object({ action: z.literal('seek'), simTimeS: z.number().min(0) }),
]);

export const sendSchema = z.object({ serviceId: z.string(), fixture: fixtureSchema.nullable() });
export const incidentSchema = z.object({ name: z.string().max(200), kind: incidentKindSchema, durationS: z.number().positive().nullable() });
export const satelliteActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('enable'), satelliteId: z.string() }),
  z.object({ action: z.literal('disable'), satelliteId: z.string() }),
  z.object({ action: z.literal('remove'), satelliteId: z.string() }),
  z.object({ action: z.literal('add'), satellite: satelliteSchema }),
  z.object({ action: z.literal('restore-defaults') }),
]);
export const incidentEndSchema = z.object({ incidentId: z.string() });
export const nodeActionSchema = z.object({ nodeId: z.string(), enabled: z.boolean() });
export const interfaceActionSchema = z.object({ nodeId: z.string(), interfaceId: z.string(), enabled: z.boolean() });
export const environmentActionSchema = z.object({ enabled: z.boolean() });
export const profileActionSchema = z.object({ profile: z.enum(['classical', 'post-quantum', 'hybrid']) });
export const constellationActionSchema = z.object({ source: z.enum(['synthetic', 'celestrak-gp']) });
export const presetActionSchema = z.object({ id: z.enum(['turin', 'world']) });

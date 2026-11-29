// Shared MINERVA domain model. Scenario* types are the persisted, user-editable
// configuration. Runtime*/Snapshot types are produced by the authoritative engine
// and rendered by the interface. Physical units are encoded in field names.

export type Provenance = 'Official' | 'Recorded' | 'Calculated' | 'Modelled' | 'Synthetic' | 'Unknown';

export type Band = 'Ka' | 'Ku';
export type AdaptationMode = 'ACM' | 'CCM';
/** hybrid = classical and post-quantum together (both signatures must verify; KEM secrets combined). */
export type CryptoProfileId = 'classical' | 'post-quantum' | 'hybrid';
export type OrbitClass = 'LEO' | 'MEO' | 'GEO';

export interface GeodeticPosition {
  latitudeDeg: number;
  longitudeDeg: number;
  altitudeM: number;
}

// ---------------------------------------------------------------- orbits

export interface KeplerianElements {
  kind: 'keplerian';
  epochIso: string;
  semiMajorAxisM: number;
  eccentricity: number;
  inclinationDeg: number;
  raanDeg: number;
  argumentOfPerigeeDeg: number;
  meanAnomalyDeg: number;
  /** Apply J2 secular drift of RAAN, argument of perigee and mean anomaly. */
  applyJ2: boolean;
}

/** Galileo almanac as defined by the Galileo OS SIS ICD (angles in semicircles). */
export interface GalileoAlmanacElements {
  kind: 'galileo-almanac';
  svid: number;
  deltaSqrtSemiMajorAxisSqrtM: number;
  eccentricity: number;
  deltaInclinationSemicircles: number;
  rightAscensionSemicircles: number;
  rateOfRightAscensionSemicirclesPerS: number;
  argumentOfPerigeeSemicircles: number;
  meanAnomalySemicircles: number;
  referenceTimeS: number;
  referenceWeekModulo4: number;
  e1bHealthStatus: number | null;
}

/**
 * General-perturbations mean elements (CCSDS OMM, as distributed by CelesTrak).
 * Valid only with the SGP4/SDP4 propagator; never propagated with Kepler or the
 * Galileo almanac algorithm. Angles in degrees, mean motion in revolutions/day.
 */
export interface Sgp4OmmElements {
  kind: 'sgp4-omm';
  objectName: string;
  objectId: string;
  noradCatalogNumber: number;
  /** UTC epoch of the element set (ISO 8601 with Z). */
  epochIso: string;
  meanMotionRevPerDay: number;
  eccentricity: number;
  inclinationDeg: number;
  raanDeg: number;
  argumentOfPericenterDeg: number;
  meanAnomalyDeg: number;
  /** SGP4 drag term B* in 1/Earth radii. */
  bstarPerEarthRadius: number;
  meanMotionDotRevPerDay2: number;
  meanMotionDdotRevPerDay3: number;
  elementSetNumber: number;
  revolutionAtEpoch: number;
}

export type OrbitalRecord = KeplerianElements | GalileoAlmanacElements | Sgp4OmmElements;

export interface SatelliteBandPayload {
  band: Band;
  eirpDbw: number;
  gOverTDbPerK: number;
  downlinkSymbolRateBaud: number;
}

export interface InterSatelliteInterface {
  /** Fictional interface type. Only satellites sharing a type can link. */
  interfaceType: 'optical-1550nm' | 'rf-ka-isl';
  maxRangeKm: number;
  capacityBitsPerSecond: number;
  /** Explicit neighbour list; ISLs are never formed automatically to all satellites. */
  neighbourSatelliteIds: string[];
}

export interface ScenarioSatellite {
  id: string;
  name: string;
  role: 'communication' | 'navigation';
  orbitClass: OrbitClass;
  provenance: Provenance;
  sourceId: string;
  enabled: boolean;
  orbit: OrbitalRecord;
  bands: SatelliteBandPayload[];
  isl: InterSatelliteInterface | null;
}

// ---------------------------------------------------------------- ground

export type GroundNodeKind = 'userTerminal' | 'gateway' | 'server';

export interface GroundRadioInterface {
  id: string;
  band: Band;
  eirpDbw: number;
  gOverTDbPerK: number;
  uplinkSymbolRateBaud: number;
  adaptation: AdaptationMode;
  /** Required when adaptation is CCM. */
  ccmModcodId: string | null;
  elevationMaskDeg: number;
  enabled: boolean;
  /** Physical antenna diameter (fictional template value); used by ITU-R P.618 scintillation. */
  antennaDiameterM: number;
}

export interface ScenarioGroundNode {
  id: string;
  name: string;
  kind: GroundNodeKind;
  /** Physical site; nodes on one site share site-level dependencies such as power. */
  siteId: string;
  position: GeodeticPosition;
  enabled: boolean;
  /** Number of simultaneous satellite contacts (antennas). Terminals: 1. */
  antennaCount: number;
  interfaces: GroundRadioInterface[];
  /** Layout hint for the logical topology editor. */
  topologyPosition: { x: number; y: number };
}

export interface ScenarioTerrestrialLink {
  id: string;
  name: string;
  nodeAId: string;
  nodeBId: string;
  capacityBitsPerSecond: number;
  lengthKm: number;
  enabled: boolean;
}

// ---------------------------------------------------------------- environment

export interface PrecipitationSample {
  timeIso: string;
  /** Mean rate over the accumulation interval (e.g. ERA5 tp × 1000 for 1 h). */
  meanRateMmPerHour: number;
}

export interface PrecipitationSeries {
  siteNodeId: string;
  sourceId: string;
  provenance: Provenance;
  accumulationIntervalS: number;
  samples: PrecipitationSample[];
}

/** Total column cloud liquid water (kg/m²) at a site, hourly instantaneous values. */
export interface CloudWaterSeries {
  siteNodeId: string;
  sourceId: string;
  provenance: Provenance;
  samples: Array<{ timeIso: string; liquidWaterKgPerM2: number }>;
}

export interface EnvironmentConfig {
  enabled: boolean;
  /** Rain height above mean sea level (P.839 concept; supplied as an assumption). */
  rainHeightKm: number;
  /** Representative-rate assumption: representative = mean × factor. */
  representativeRateFactor: number;
  precipitation: PrecipitationSeries[];
  /** ITU-R P.840 cloud attenuation input; empty = cloud attenuation not applied (reported per link). */
  cloudLiquidWater: CloudWaterSeries[];
  /** ITU-R P.618 scintillation: N_wet per site (from ERA5 via P.453) and the time percentage applied. */
  scintillation: { timePercent: number; sites: Array<{ siteNodeId: string; wetRefractivity: number; sourceId: string; provenance: Provenance }> };
}

// ---------------------------------------------------------------- timing

export type TimingReferenceKind = 'gnss-galileo' | 'network' | 'independent';

export interface TimingReferenceConfig {
  id: string;
  name: string;
  kind: TimingReferenceKind;
  priority: number;
  /** One-sigma uncertainty contributed while locked to this reference. */
  lockedUncertaintyNs: number;
  /** Condition (dependency graph) that must hold for the reference to be available. */
  requiresConditionId: string | null;
  enabled: boolean;
}

export interface OscillatorConfig {
  name: string;
  /** Residual fractional frequency offset at entry into holdover (dimensionless). */
  fractionalFrequencyOffset: number;
  /** Linear frequency drift (aging) per second (1/s). */
  agingPerSecond: number;
}

export interface TimingReceiverConfig {
  id: string;
  name: string;
  nodeId: string;
  galileoElevationMaskDeg: number;
  minimumGalileoSatellites: number;
  references: TimingReferenceConfig[];
  oscillator: OscillatorConfig;
  /** Galileo OSNMA navigation-message authentication: forged signals are detected and rejected. */
  osnmaEnabled: boolean;
}

// ---------------------------------------------------------------- security

export type IdentityStatus = 'trusted' | 'restricted' | 'revoked';

export interface ScenarioIdentity {
  id: string;
  nodeId: string;
  status: IdentityStatus;
  /** Services this identity may originate. Restricted identities usually have none. */
  permittedServiceIds: string[];
}

// ---------------------------------------------------------------- dependencies

export type ConditionKind =
  | { type: 'nodeOperational'; nodeId: string }
  | { type: 'terrestrialLinkUp'; linkId: string }
  | { type: 'timingAcceptable'; receiverId: string; maxUncertaintyNs: number }
  | { type: 'identityTrusted'; identityId: string }
  | { type: 'sitePower'; siteId: string }
  | { type: 'composite'; allOf: string[]; anyOf: string[][] };

export interface DependencyCondition {
  id: string;
  name: string;
  kind: ConditionKind;
}

// ---------------------------------------------------------------- services & contracts

export interface ServiceFlow {
  id: string;
  name: string;
  sourceNodeId: string;
  destinationNodeId: string;
  senderIdentityId: string;
  recipientIdentityId: string;
  payloadBytes: number;
  intervalMs: number;
  startS: number;
  endS: number;
  deadlineMs: number;
  noRoutePolicy: 'queue' | 'fail';
  maxQueueMs: number;
  /** Composite condition that must hold for the service to be eligible at send time. */
  eligibilityConditionId: string | null;
  /**
   * Real file carried by the service in chunks of `payloadBytes` (the Copernicus CSV catalogue).
   * Absent = synthetic application payload of `payloadBytes`.
   */
  payloadSource?: 'copernicus-catalogue' | undefined;
}

export type Requirement =
  | { kind: 'maxDeliveryDelay'; maxDelayMs: number; minOnTimeRatio: number }
  | { kind: 'minDeliveryRatio'; minRatio: number }
  | { kind: 'minCommunicationAvailability'; minRatio: number }
  | { kind: 'maxTimingUncertainty'; receiverId: string; maxUncertaintyNs: number }
  | { kind: 'minCapacity'; minBitsPerSecond: number }
  | { kind: 'requiredAuthentication' }
  | { kind: 'requiredCryptoProfile'; profile: CryptoProfileId }
  | { kind: 'requiredOfficialSatelliteStatus' }
  | { kind: 'requiredTerrainEvidence' }
  /** Every file transfer completed in the run reassembles to the publisher's SHA-256 (at least one must complete). */
  | { kind: 'requiredFileIntegrity' };

export interface ServiceContract {
  serviceId: string;
  minimumSamples: number;
  requirements: Requirement[];
}

// ---------------------------------------------------------------- incidents

export type FixtureKind = 'tamperedCiphertext' | 'invalidSignature' | 'replay' | 'unknownIdentity' | 'revokedIdentity' | 'restrictedIdentity';

export type IncidentKind =
  | { type: 'gatewayOutage'; nodeId: string }
  | { type: 'satelliteFailure'; satelliteId: string }
  | { type: 'terrestrialLinkCut'; linkId: string }
  | { type: 'receiverDegradation'; receiverId: string; suppressedSatelliteCount: number }
  | { type: 'timingReferenceLoss'; receiverId: string; referenceId: string }
  | { type: 'sitePowerLoss'; siteId: string }
  | { type: 'credentialRevocation'; identityId: string }
  | { type: 'protectedMessageFixture'; serviceId: string; fixture: FixtureKind }
  // Threat library (docs/FEATURE_REQUIREMENTS.md R1–R3). All synthetic and in-process.
  /** Volumetric flood: `offeredLoadBitsPerSecond` consumes capacity on every link of the node (both directions). */
  | { type: 'trafficFlood'; nodeId: string; offeredLoadBitsPerSecond: number }
  /** Ransomware on a ground station: the node is out of service until the incident ends (recovery). */
  | {
      type: 'groundStationRansomware';
      nodeId: string;
      /** Share of capacity the station keeps (0 or absent = station down; e.g. 0.5 = half its modems still run). */
      remainingCapacityFraction?: number | undefined;
    }
  /** KA-SAT pattern: management-plane breach wipes the listed user terminals until re-provisioned. */
  | {
      type: 'managementPlaneCompromise';
      terminalNodeIds: string[];
      /** Share of the listed terminals actually wiped (absent = all); the subset is chosen from the seed. */
      fractionWiped?: number | undefined;
    }
  /** Area jamming: timing receivers within `radiusKm` of the point lose every Galileo signal. */
  | { type: 'gnssJamming'; latitudeDeg: number; longitudeDeg: number; radiusKm: number }
  /** Spoofing: forged Galileo signals drag the receiver's time by `timeErrorRateNsPerS` unless OSNMA rejects them. */
  | {
      type: 'gnssSpoofing';
      receiverId: string;
      timeErrorRateNsPerS: number;
      /** forged-data (default): fabricated navigation data; meaconing: authentic signals re-broadcast with a growing delay. */
      method?: 'forged-data' | 'meaconing' | undefined;
    };

export interface ScheduledIncident {
  id: string;
  name: string;
  startS: number;
  /** null = until end of run; fixtures are instantaneous. */
  endS: number | null;
  kind: IncidentKind;
}

// ---------------------------------------------------------------- scenario

export interface Scenario {
  schemaVersion: 1;
  id: string;
  name: string;
  description: string;
  epochIso: string;
  durationS: number;
  seed: number;
  geometryTickMs: number;
  handoverDurationMs: number;
  handoverHysteresisDb: number;
  routingEnvelopeBytes: number;
  cryptoProfile: CryptoProfileId;
  /** Explicit processing-delay parameters (captured from a benchmark, see docs). */
  modelledCryptoProcessingMs: Record<CryptoProfileId, { protect: number; verify: number }>;
  satellites: ScenarioSatellite[];
  groundNodes: ScenarioGroundNode[];
  terrestrialLinks: ScenarioTerrestrialLink[];
  environment: EnvironmentConfig;
  timingReceivers: TimingReceiverConfig[];
  identities: ScenarioIdentity[];
  conditions: DependencyCondition[];
  services: ServiceFlow[];
  contracts: ServiceContract[];
  incidents: ScheduledIncident[];
  /** Downstream critical-infrastructure functions that consume the services (impact analysis). */
  criticalConsumers: CriticalConsumer[];
}

export type CriticalSector = 'energy' | 'telecom' | 'transport' | 'finance' | 'emergency' | 'government' | 'other';

export interface CriticalConsumer {
  id: string;
  name: string;
  sector: CriticalSector;
  /** Services this function depends on. */
  dependsOnServiceIds: string[];
  /** true: down when ANY dependency is unavailable; false: down only when ALL are. */
  requiresAll: boolean;
  /** Cost of one hour of downtime supplied by the user; null = not stated (no € figure is shown). */
  costPerHourEur: number | null;
}

// ---------------------------------------------------------------- runtime

export type LinkKind = 'ground-satellite' | 'inter-satellite' | 'terrestrial';

export interface DirectionalLinkMetrics {
  fromId: string;
  toId: string;
  frequencyGHz: number | null;
  freeSpaceLossDb: number | null;
  rainAttenuationDb: number | null;
  rainRateMmPerHour: number | null;
  /** ITU-R P.840 slant-path cloud attenuation; null when no cloud data. */
  cloudAttenuationDb: number | null;
  /** ITU-R P.618 scintillation fade exceeded `environment.scintillation.timePercent` % of the time; null without N_wet. */
  scintillationFadeDb: number | null;
  carrierToNoiseDensityDbHz: number | null;
  esN0Db: number | null;
  modcodId: string | null;
  marginDb: number | null;
  capacityBitsPerSecond: number;
}

export interface LinkState {
  id: string;
  kind: LinkKind;
  nodeAId: string;
  nodeBId: string;
  band: Band | null;
  interfaceId: string | null;
  /** Geometry/compatibility/RF eligibility. */
  eligible: boolean;
  /** Selected by the antenna/handover model and therefore usable for routing. */
  active: boolean;
  /** Why the link is (in)eligible; first entry is "eligible" when usable. */
  reasons: string[];
  /** Informational evidence notes (unknown terrain, missing precipitation, …). */
  notes: string[];
  rangeM: number;
  /** Range rate from consecutive geometry evaluations (m/s, positive = receding); null until known. */
  rangeRateMps: number | null;
  /** Doppler shift of the downlink carrier (Hz) = −f·ṙ/c; null for terrestrial links or until known. */
  dopplerShiftHz: number | null;
  elevationDeg: number | null;
  azimuthDeg: number | null;
  propagationDelayMs: number;
  terrainEvidence: 'clear' | 'obstructed' | 'unknown' | 'not-applicable';
  forward: DirectionalLinkMetrics;
  reverse: DirectionalLinkMetrics;
}

export interface SatelliteState {
  id: string;
  ecefM: [number, number, number];
  geodetic: GeodeticPosition;
}

export type TimingMode = 'locked' | 'holdover' | 'unavailable';

export interface TimingReferenceState {
  id: string;
  available: boolean;
  reason: string;
}

export interface GalileoReceptionState {
  expectedSatelliteIds: string[];
  eligibleSatelliteIds: string[];
  observedSatelliteIds: string[];
  geometrySource: Provenance;
  statusEvidence: 'official' | 'missing';
  observationSource: 'recorded' | 'simulated';
  classification: AnomalyClassification;
}

export type AnomalyClassificationKind =
  | 'Nominal reception'
  | 'Documented satellite service disruption'
  | 'Unexpected reception degradation'
  | 'Authentication not evaluated'
  | 'Timing inconsistency'
  | 'Insufficient evidence'
  | 'Authentication failure — spoofing suspected';

export interface AnomalyClassification {
  kind: AnomalyClassificationKind;
  evidence: string[];
  limitations: string[];
}

export interface TimingState {
  receiverId: string;
  mode: TimingMode;
  selectedReferenceId: string | null;
  holdoverStartedAtMs: number | null;
  estimatedUncertaintyNs: number | null;
  /**
   * Ground truth known only inside the simulation: the receiver's actual time error.
   * Equals the estimate unless an undetected attack (spoofing) drags the clock.
   */
  trueTimeErrorNs: number | null;
  /** True while forged signals are being accepted without detection. */
  spoofingUndetected: boolean;
  references: TimingReferenceState[];
  galileo: GalileoReceptionState;
}

export type TraceEventKind =
  | 'message-created'
  | 'identity-evaluated'
  | 'service-evaluated'
  | 'session-selected'
  | 'payload-encrypted'
  | 'message-signed'
  | 'packet-serialized'
  | 'route-calculated'
  | 'no-route'
  | 'queued'
  | 'hop-transmit'
  | 'hop-received'
  | 'hop-interrupted'
  | 'reroute'
  | 'destination-verification'
  | 'accepted'
  | 'rejected'
  | 'dropped'
  | 'file-verified';

export interface TraceEvent {
  sequence: number;
  simTimeMs: number;
  kind: TraceEventKind;
  messageId: string;
  attemptId: string | null;
  nodeId: string | null;
  linkId: string | null;
  summary: string;
  details: Record<string, string | number | boolean | null>;
}

export interface HopRecord {
  linkId: string;
  fromId: string;
  toId: string;
  linkKind: LinkKind;
  band: Band | null;
  startMs: number;
  queueingDelayMs: number;
  transmissionDelayMs: number;
  propagationDelayMs: number;
  arrivalMs: number;
  capacityBitsPerSecond: number;
  rangeM: number;
  elevationDeg: number | null;
  esN0Db: number | null;
  marginDb: number | null;
  rainAttenuationDb: number | null;
  modcodId: string | null;
  status: 'scheduled' | 'delivered' | 'interrupted';
}

export interface TransmissionAttempt {
  id: string;
  messageId: string;
  startedAtMs: number;
  fromNodeId: string;
  routeLinkIds: string[];
  hops: HopRecord[];
  outcome: 'in-flight' | 'arrived' | 'interrupted';
}

export type MessageStatus = 'created' | 'blocked' | 'in-flight' | 'queued' | 'accepted' | 'rejected' | 'dropped';

export interface ProcessingStep {
  operation: string;
  result: 'ok' | 'failed';
  measuredMs: number;
  detail: string;
}

export interface MessageHeaderView {
  field: string;
  value: string;
  authenticated: boolean;
}

export interface SecurityOutcome {
  check: string;
  result: 'passed' | 'failed' | 'not-reached';
  detail: string;
}

export interface MessageRecord {
  id: string;
  serviceId: string;
  sourceNodeId: string;
  destinationNodeId: string;
  createdAtMs: number;
  deadlineAtMs: number;
  status: MessageStatus;
  statusReason: string;
  cryptoProfile: CryptoProfileId;
  fixture: FixtureKind | null;
  payloadBytes: number;
  protectedBytes: number;
  transmittedBytes: number;
  cryptographicOverheadBytes: number;
  attempts: TransmissionAttempt[];
  processing: ProcessingStep[];
  headers: MessageHeaderView[];
  security: SecurityOutcome[];
  bytesHex: string;
  completedAtMs: number | null;
  queuedDurationMs: number;
  /** Key-establishment handshake traffic (not service traffic; excluded from service metrics). */
  handshake?: boolean;
}

export interface HandoverRecord {
  atMs: number;
  nodeId: string;
  fromLinkId: string | null;
  toLinkId: string | null;
  durationMs: number;
  reason: string;
  interruptedAttemptIds: string[];
}

export interface LogEntry {
  simTimeMs: number;
  category: 'communication' | 'security' | 'environment' | 'timing' | 'incident' | 'engine';
  message: string;
}

export interface ConditionResult {
  id: string;
  satisfied: boolean | null;
  explanation: string;
}

export interface EngineSnapshot {
  scenarioId: string;
  scenarioName: string;
  epochIso: string;
  simTimeMs: number;
  durationMs: number;
  running: boolean;
  speed: number;
  pendingEvents: number;
  cryptoProfile: CryptoProfileId;
  satellites: SatelliteState[];
  links: LinkState[];
  timing: TimingState[];
  conditions: ConditionResult[];
  activeIncidentIds: string[];
  /** Active incidents with their parameters (for map/globe overlays). */
  activeIncidents: ScheduledIncident[];
  /** Ground nodes currently operational (enabled and not knocked out by an incident). */
  operationalNodeIds: string[];
  messages: MessageRecord[];
  trace: TraceEvent[];
  handovers: HandoverRecord[];
  log: LogEntry[];
}

// The single authoritative MINERVA simulation. Topology, map, orbital view,
// packet tracer and assessment runner all read state from one instance of this
// class; nothing else computes geometry, links, routes or outcomes.
//
// Time model: discrete events on a simulated clock (ms since scenario epoch).
// Geometry, link budgets, antenna assignment, timing and dependency state are
// re-evaluated on every geometry tick and on handover completion; link state is
// piecewise constant between evaluations (documented assumption). Wall-clock
// playback speed never influences ordering or outcomes.

import type {
  ConditionResult,
  EngineSnapshot,
  FixtureKind,
  GroundNodeKind,
  HandoverRecord,
  HopRecord,
  IncidentKind,
  LinkState,
  LogEntry,
  MessageRecord,
  SatelliteState,
  Scenario,
  ScenarioGroundNode,
  ScenarioSatellite,
  ScheduledIncident,
  ServiceFlow,
  TimingReferenceState,
  TimingState,
  TraceEvent,
  TraceEventKind,
} from '../../shared/domain.ts';
import { headerView, verifyProtectedMessage, type ReplayWindow, type Session } from '../cryptography/protectedMessage.ts';
import { assertProfileAvailable } from '../cryptography/primitives.ts';
import { officialGalileoHealthAt, type LoadedDatasets, emptyDatasets } from '../data/datasets.ts';
import { evaluateConditions, type ConditionFacts } from '../dependencies/dependencyGraph.ts';
import { computeHorizonMask } from '../environment/terrain.ts';
import { lookupPrecipitation } from '../environment/precipitation.ts';
import { AntennaAssignment } from '../network/handover.ts';
import { capacityTowards, directionMetrics, evaluateLinks } from '../network/linkEvaluation.ts';
import { directedLinkKey, findRoute, hopDelayMs, type RoutingContext } from '../network/routing.ts';
import { ecefToGeodetic, type Vector3 } from '../orbital/frames.ts';
import { orbitPeriodS, propagateOrbitEcef } from '../orbital/propagate.ts';
import { IdentityRegistry } from '../security/identity.ts';
import { assessGalileoReception } from '../timing/galileoReception.ts';
import { recordedSvidsAt } from '../timing/rinex.ts';
import { forgeSubframe, OSNMA_SUBFRAME_MS, OsnmaBroadcaster, OsnmaVerifier, type OsnmaVerification } from '../timing/osnma.ts';
import { TimingReceiverModel } from '../timing/timingModel.ts';
import { EventQueue } from './eventQueue.ts';
import { buildMessage, createOutsiderRegistry, sessionFor, type MessageFactoryState } from './messageFactory.ts';
import { chunkCount, chunkOf, decodeFileChunk, encodeFileChunk, FILE_CHUNK_PAYLOAD_TYPE, FileReassembler, type FileTransferRecord } from './fileTransfer.ts';

type EngineEvent =
  | { type: 'incident-start'; incidentId: string }
  | { type: 'incident-end'; incidentId: string }
  | { type: 'tick'; reason: 'geometry' | 'handover-complete' }
  | { type: 'send'; serviceId: string; fixture: FixtureKind | null; recurring: boolean }
  | { type: 'hop-start'; attemptId: string; hopIndex: number }
  | { type: 'hop-arrive'; attemptId: string; hopIndex: number };

const EVENT_RANK: Record<EngineEvent['type'], number> = {
  'incident-start': 0,
  'incident-end': 0,
  tick: 1,
  send: 2,
  'hop-arrive': 3,
  'hop-start': 4,
};

export interface AvailabilitySample {
  timeMs: number;
  routeExists: boolean;
  serviceEligible: boolean | null;
  bottleneckCapacityBitsPerSecond: number;
}

export interface TimingSample {
  timeMs: number;
  mode: TimingState['mode'];
  uncertaintyNs: number | null;
  /** Simulation ground truth (differs from the estimate only under undetected spoofing). */
  trueErrorNs: number | null;
}

export interface ProcessedEventSummary {
  type: EngineEvent['type'];
  timeMs: number;
  messageId: string | null;
}

const MAX_TRACE_EVENTS = 200_000;
const MAX_LOG_ENTRIES = 5_000;

function greatCircleKm(latitudeADeg: number, longitudeADeg: number, latitudeBDeg: number, longitudeBDeg: number): number {
  const toRad = Math.PI / 180;
  const dLat = (latitudeBDeg - latitudeADeg) * toRad;
  const dLon = (longitudeBDeg - longitudeADeg) * toRad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(latitudeADeg * toRad) * Math.cos(latitudeBDeg * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function hashToUnit(text: string, seed: number): number {
  let hash = seed >>> 0;
  for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 2_654_435_761) >>> 0;
  return hash / 4_294_967_296;
}

export interface EngineOptions {
  datasets?: LoadedDatasets;
}

export class SimulationEngine {
  readonly scenario: Scenario;
  readonly datasets: LoadedDatasets;
  private readonly epochMs: number;
  private nowMs = 0;
  private readonly queue = new EventQueue<EngineEvent>();

  private readonly registry: IdentityRegistry;
  private readonly factory: MessageFactoryState;
  private readonly replayWindowsByRecipient = new Map<string, Map<string, ReplayWindow>>();
  private readonly originalIdentityStatus = new Map<string, string>();

  private satelliteStates: SatelliteState[] = [];
  private satellitePositions = new Map<string, Vector3>();
  private readonly propagationFailures = new Set<string>();
  private links: LinkState[] = [];
  private linksById = new Map<string, LinkState>();
  private readonly antennas: AntennaAssignment;
  private readonly horizonMasks = new Map<string, Array<number | null>>();
  private readonly timingModels = new Map<string, TimingReceiverModel>();
  private timingStates: TimingState[] = [];
  private conditionResults = new Map<string, ConditionResult>();
  private readonly activeIncidents = new Map<string, ScheduledIncident>();
  /** Actual end time of incidents that have ended (scheduled or ended early by the user). */
  private readonly incidentEndedAtMs = new Map<string, number>();
  /** Destination-side reassembly of real files carried by services (Copernicus catalogue). */
  private readonly reassembler = new FileReassembler();
  /** Next file chunk to send, per file-carrying service. */
  private readonly fileChunkCursor = new Map<string, number>();
  private readonly scheduledActivationTimes = new Set<number>();

  private readonly messages = new Map<string, MessageRecord>();
  private readonly messageBytes = new Map<string, Buffer>();
  private readonly attemptOwner = new Map<string, MessageRecord>();
  private readonly queued = new Map<string, { nodeId: string; sinceMs: number }>();
  private readonly busyUntil = new Map<string, number>();
  private readonly trace: TraceEvent[] = [];
  private readonly log: LogEntry[] = [];
  private readonly handovers: HandoverRecord[] = [];
  readonly availabilitySamples = new Map<string, AvailabilitySample[]>();
  readonly timingSamples = new Map<string, TimingSample[]>();
  private lastRainRates = new Map<string, number | null>();
  private readonly spoofingStartMs = new Map<string, number>();
  /** OSNMA state per receiver with OSNMA enabled (real TESLA key chain; see server/timing/osnma.ts). */
  private readonly osnma = new Map<
    string,
    {
      broadcaster: OsnmaBroadcaster;
      verifier: OsnmaVerifier;
      nextIndex: number;
      forgedInWindow: boolean;
      alarmSinceMs: number | null;
      last: OsnmaVerification | null;
    }
  >();
  /** Receivers whose GNSS time was flagged by the cross-check against an independent reference. */
  private readonly crossCheckAlarmSinceMs = new Map<string, number>();
  private previousRanges = new Map<string, { rangeM: number; timeMs: number; rangeRateMps: number | null; dopplerShiftHz: number | null }>();
  private messageCounter = 0;
  private handshakeCounter = 0;
  /** Sessions whose key-establishment message has been put on the network. */
  private readonly handshakeSessions = new Set<string>();
  private attemptCounter = 0;
  private traceCounter = 0;
  private manualIncidentCounter = 0;

  constructor(scenario: Scenario, options: EngineOptions = {}) {
    this.scenario = structuredClone(scenario);
    this.datasets = options.datasets ?? emptyDatasets();
    this.epochMs = Date.parse(this.scenario.epochIso);
    if (!Number.isFinite(this.epochMs)) throw new Error(`Invalid scenario epoch ${this.scenario.epochIso}`);
    assertProfileAvailable(this.scenario.cryptoProfile);
    this.antennas = new AntennaAssignment(this.scenario.handoverDurationMs, this.scenario.handoverHysteresisDb);

    this.registry = new IdentityRegistry(this.scenario.cryptoProfile, this.scenario.identities);
    for (const identity of this.scenario.identities) this.originalIdentityStatus.set(identity.id, identity.status);
    this.factory = {
      registry: this.registry,
      sessions: new Map<string, Session>(),
      outsiderRegistry: createOutsiderRegistry(this.scenario.cryptoProfile),
      lastAcceptedBytesByService: new Map(),
    };
    for (const service of this.scenario.services) {
      // Sessions are provisioned locally before the run (not transmitted through the network).
      const session = this.sessionFor(service);
      this.logEntry(
        'engine',
        `Session ${session.id} keys derived locally; its ${session.keyEstablishmentMessageBytes} B key-establishment message is sent through the network before the first transmission`,
      );
    }
    for (const node of this.scenario.groundNodes) {
      const grid = this.datasets.elevationBySite.get(node.id) ?? null;
      if (grid) this.horizonMasks.set(node.id, computeHorizonMask(grid, node.position));
    }
    for (const receiver of this.scenario.timingReceivers) {
      this.timingModels.set(receiver.id, new TimingReceiverModel(receiver));
      if (receiver.osnmaEnabled) {
        const broadcaster = new OsnmaBroadcaster(this.scenario.seed, Math.ceil((this.scenario.durationS * 1000) / OSNMA_SUBFRAME_MS) + 2);
        const verifier = new OsnmaVerifier(broadcaster.root, broadcaster.rootSignature, broadcaster.publicKey);
        this.osnma.set(receiver.id, { broadcaster, verifier, nextIndex: 1, forgedInWindow: false, alarmSinceMs: null, last: null });
      }
    }

    const durationMs = this.scenario.durationS * 1000;
    for (let time = 0; time <= durationMs; time += this.scenario.geometryTickMs) this.queue.push(time, EVENT_RANK.tick, { type: 'tick', reason: 'geometry' });
    for (const service of this.scenario.services) {
      this.queue.push(service.startS * 1000, EVENT_RANK.send, { type: 'send', serviceId: service.id, fixture: null, recurring: true });
    }
    for (const incident of this.scenario.incidents) this.scheduleIncident(incident);
    this.recompute();
  }

  // ------------------------------------------------------------ control

  // ---- Clock and stepping (the only way simulated time advances) -----------------------------------------------

  get simTimeMs(): number {
    return this.nowMs;
  }

  get durationMs(): number {
    return this.scenario.durationS * 1000;
  }

  get pendingEvents(): number {
    return this.queue.size;
  }

  /** Processes exactly one event. Returns null when the queue is exhausted or the run has ended. */
  step(): ProcessedEventSummary | null {
    const next = this.queue.peek();
    if (!next || next.timeMs > this.durationMs) return null;
    this.queue.pop();
    this.nowMs = Math.max(this.nowMs, next.timeMs);
    const event = next.payload;
    this.process(event);
    return { type: event.type, timeMs: this.nowMs, messageId: this.messageIdOf(event) };
  }

  /** Processes every event up to and including `targetMs`, then advances the clock to it. */
  runUntil(targetMs: number): number {
    const target = Math.min(targetMs, this.durationMs);
    let processed = 0;
    for (;;) {
      const next = this.queue.peek();
      if (!next || next.timeMs > target) break;
      this.step();
      processed++;
    }
    this.nowMs = Math.max(this.nowMs, target);
    return processed;
  }

  runToEnd(): void {
    this.runUntil(this.durationMs);
  }

  /** Steps until a hop event of `messageId` has been processed (bounded). */
  stepToNextHop(messageId: string, maxEvents = 50_000): ProcessedEventSummary | null {
    for (let count = 0; count < maxEvents; count++) {
      const summary = this.step();
      if (!summary) return null;
      if ((summary.type === 'hop-start' || summary.type === 'hop-arrive') && summary.messageId === messageId) return summary;
    }
    return null;
  }

  stepToNextMessage(maxEvents = 50_000): ProcessedEventSummary | null {
    for (let count = 0; count < maxEvents; count++) {
      const summary = this.step();
      if (!summary) return null;
      if (summary.type === 'send') return summary;
    }
    return null;
  }

  // ---- Interactive commands (send, incidents, satellites, nodes, environment) ----------------------------------

  sendMessageNow(serviceId: string, fixture: FixtureKind | null): void {
    if (!this.scenario.services.some((service) => service.id === serviceId)) throw new Error(`Unknown service ${serviceId}`);
    this.queue.push(this.nowMs, EVENT_RANK.send, { type: 'send', serviceId, fixture, recurring: false });
  }

  startIncidentNow(name: string, kind: IncidentKind, durationS: number | null): string {
    const id = `manual-${++this.manualIncidentCounter}`;
    const startS = this.nowMs / 1000;
    const incident: ScheduledIncident = { id, name, startS, endS: durationS === null ? null : startS + durationS, kind };
    this.scenario.incidents.push(incident);
    this.scheduleIncident(incident);
    return id;
  }

  endIncidentNow(incidentId: string): void {
    if (this.activeIncidents.has(incidentId)) this.queue.push(this.nowMs, EVENT_RANK['incident-end'], { type: 'incident-end', incidentId });
  }

  setSatelliteEnabled(satelliteId: string, enabled: boolean): void {
    const satellite = this.scenario.satellites.find((candidate) => candidate.id === satelliteId);
    if (!satellite) throw new Error(`Unknown satellite ${satelliteId}`);
    satellite.enabled = enabled;
    this.logEntry('engine', `${satelliteId} ${enabled ? 'enabled' : 'disabled'} by user`);
    this.recompute();
  }

  addSatellite(satellite: ScenarioSatellite): void {
    if (this.scenario.satellites.some((candidate) => candidate.id === satellite.id)) throw new Error(`Satellite ${satellite.id} already exists`);
    this.scenario.satellites.push(structuredClone(satellite));
    this.logEntry('engine', `${satellite.id} added (${satellite.provenance})`);
    this.recompute();
  }

  removeSatellite(satelliteId: string): void {
    const index = this.scenario.satellites.findIndex((candidate) => candidate.id === satelliteId);
    if (index < 0) throw new Error(`Unknown satellite ${satelliteId}`);
    this.scenario.satellites.splice(index, 1);
    this.logEntry('engine', `${satelliteId} removed from scenario`);
    this.recompute();
  }

  setGroundNodeEnabled(nodeId: string, enabled: boolean): void {
    const node = this.groundNode(nodeId);
    node.enabled = enabled;
    this.logEntry('engine', `${nodeId} ${enabled ? 'enabled' : 'disabled'} by user`);
    this.recompute();
  }

  setInterfaceEnabled(nodeId: string, interfaceId: string, enabled: boolean): void {
    const radio = this.groundNode(nodeId).interfaces.find((candidate) => candidate.id === interfaceId);
    if (!radio) throw new Error(`Unknown interface ${interfaceId}`);
    radio.enabled = enabled;
    this.logEntry('engine', `${nodeId}/${interfaceId} ${enabled ? 'enabled' : 'disabled'} by user`);
    this.recompute();
  }

  setEnvironmentEnabled(enabled: boolean): void {
    this.scenario.environment.enabled = enabled;
    this.logEntry('environment', `Environmental attenuation ${enabled ? 'enabled' : 'disabled'} by user`);
    this.recompute();
  }

  // ------------------------------------------------------------ queries

  // ---- Read-only queries used by the API, assessments and tests ------------------------------------------------

  link(linkId: string): LinkState | undefined {
    return this.linksById.get(linkId);
  }

  /** Service traffic (fixtures included, handshakes excluded). */
  /** Started incidents with their actual start/end (end null while active or never ended). */
  incidentTimeline(): Array<{ incident: ScheduledIncident; active: boolean; endedAtMs: number | null }> {
    return this.scenario.incidents
      .filter((incident) => incident.startS * 1000 <= this.nowMs)
      .map((incident) => ({ incident, active: this.activeIncidents.has(incident.id), endedAtMs: this.incidentEndedAtMs.get(incident.id) ?? null }));
  }

  /** Files carried through the network and their destination-side verification. */
  fileTransfers(): FileTransferRecord[] {
    return this.reassembler.all();
  }

  allMessages(): MessageRecord[] {
    return [...this.messages.values()].filter((record) => !record.handshake);
  }

  /** Key-establishment handshake traffic. */
  handshakeMessages(): MessageRecord[] {
    return [...this.messages.values()].filter((record) => record.handshake === true);
  }

  message(messageId: string): MessageRecord | undefined {
    return this.messages.get(messageId);
  }

  traceFor(messageId: string): TraceEvent[] {
    return this.trace.filter((event) => event.messageId === messageId);
  }

  allHandovers(): HandoverRecord[] {
    return this.handovers;
  }

  conditions(): ConditionResult[] {
    return [...this.conditionResults.values()];
  }

  timing(): TimingState[] {
    return this.timingStates;
  }

  currentLinks(): LinkState[] {
    return this.links;
  }

  /** Earth-fixed track over one orbital period from the current time, using the same propagators. */
  orbitTrack(satelliteId: string, sampleCount = 90): Vector3[] {
    const satellite = this.scenario.satellites.find((candidate) => candidate.id === satelliteId);
    if (!satellite) throw new Error(`Unknown satellite ${satelliteId}`);
    const periodMs = orbitPeriodS(satellite.orbit) * 1000;
    const track: Vector3[] = [];
    for (let index = 0; index <= sampleCount; index++) {
      const unixMs = this.unixMs() + (periodMs * index) / sampleCount;
      const result = propagateOrbitEcef(satellite.orbit, unixMs);
      if (result.ecefM) track.push(result.ecefM);
    }
    return track;
  }

  snapshot(options: { running: boolean; speed: number; maxMessages?: number; maxTrace?: number }): EngineSnapshot {
    const maxMessages = options.maxMessages ?? 150;
    const maxTrace = options.maxTrace ?? 400;
    const messages = [...this.messages.values()].slice(-maxMessages).map((record) => ({ ...record, bytesHex: record.bytesHex.slice(0, 1024) }));
    return {
      scenarioId: this.scenario.id,
      scenarioName: this.scenario.name,
      epochIso: this.scenario.epochIso,
      simTimeMs: this.nowMs,
      durationMs: this.durationMs,
      running: options.running,
      speed: options.speed,
      pendingEvents: this.queue.size,
      cryptoProfile: this.scenario.cryptoProfile,
      satellites: this.satelliteStates,
      links: this.links,
      timing: this.timingStates,
      conditions: [...this.conditionResults.values()],
      activeIncidentIds: [...this.activeIncidents.keys()],
      activeIncidents: [...this.activeIncidents.values()],
      operationalNodeIds: [...this.operationalNodeIds()],
      messages,
      trace: this.trace.slice(-maxTrace),
      handovers: this.handovers.slice(-100),
      log: this.log.slice(-300),
    };
  }

  // ------------------------------------------------------------ event processing

  // ---- Event dispatch ------------------------------------------------------------------------------------------

  private messageIdOf(event: EngineEvent): string | null {
    if (event.type === 'hop-start' || event.type === 'hop-arrive') return this.attemptOwner.get(event.attemptId)?.id ?? null;
    return null;
  }

  private process(event: EngineEvent): void {
    switch (event.type) {
      case 'tick':
        if (event.reason === 'handover-complete') this.scheduledActivationTimes.delete(this.nowMs);
        this.recompute();
        if (event.reason === 'geometry') {
          this.sampleServices();
          this.retryQueued();
        }
        return;
      case 'incident-start':
        this.startIncident(event.incidentId);
        return;
      case 'incident-end':
        this.endIncident(event.incidentId);
        return;
      case 'send':
        this.handleSend(event.serviceId, event.fixture, event.recurring);
        return;
      case 'hop-start':
        this.handleHopStart(event.attemptId, event.hopIndex);
        return;
      case 'hop-arrive':
        this.handleHopArrive(event.attemptId, event.hopIndex);
        return;
    }
  }

  // ---- Incidents -----------------------------------------------------------------------------------------------

  private scheduleIncident(incident: ScheduledIncident): void {
    this.queue.push(incident.startS * 1000, EVENT_RANK['incident-start'], { type: 'incident-start', incidentId: incident.id });
    if (incident.endS !== null && incident.kind.type !== 'protectedMessageFixture') {
      this.queue.push(incident.endS * 1000, EVENT_RANK['incident-end'], { type: 'incident-end', incidentId: incident.id });
    }
  }

  private startIncident(incidentId: string): void {
    const incident = this.scenario.incidents.find((candidate) => candidate.id === incidentId);
    if (!incident) return;
    this.logEntry('incident', `Incident started: ${incident.name}`);
    if (incident.kind.type === 'protectedMessageFixture') {
      this.queue.push(this.nowMs, EVENT_RANK.send, { type: 'send', serviceId: incident.kind.serviceId, fixture: incident.kind.fixture, recurring: false });
      return;
    }
    this.activeIncidents.set(incident.id, incident);
    if (incident.kind.type === 'credentialRevocation') this.registry.setStatus(incident.kind.identityId, 'revoked');
    this.recompute();
  }

  private endIncident(incidentId: string): void {
    const incident = this.activeIncidents.get(incidentId);
    if (!incident) return;
    this.activeIncidents.delete(incidentId);
    this.incidentEndedAtMs.set(incidentId, this.nowMs);
    this.logEntry('incident', `Incident ended: ${incident.name}`);
    if (incident.kind.type === 'credentialRevocation') {
      const original = this.originalIdentityStatus.get(incident.kind.identityId);
      if (original === 'trusted' || original === 'restricted' || original === 'revoked') this.registry.setStatus(incident.kind.identityId, original);
    }
    this.recompute();
  }

  private incidentsOfType<T extends IncidentKind['type']>(type: T): Array<Extract<IncidentKind, { type: T }>> {
    const kinds: Array<Extract<IncidentKind, { type: T }>> = [];
    for (const incident of this.activeIncidents.values()) {
      if (incident.kind.type === type) kinds.push(incident.kind as Extract<IncidentKind, { type: T }>);
    }
    return kinds;
  }

  // ------------------------------------------------------------ state evaluation

  // ---- World state: positions, links, timing and dependencies (re-evaluated every geometry tick) ---------------

  private groundNode(nodeId: string): ScenarioGroundNode {
    const node = this.scenario.groundNodes.find((candidate) => candidate.id === nodeId);
    if (!node) throw new Error(`Unknown ground node ${nodeId}`);
    return node;
  }

  private unixMs(): number {
    return this.epochMs + this.nowMs;
  }

  private operationalNodeIds(): Set<string> {
    const outages = new Set([
      ...this.incidentsOfType('gatewayOutage').map((kind) => kind.nodeId),
      // Full ransomware outage only; a partial one keeps the station up at reduced capacity (applyDegradations).
      ...this.incidentsOfType('groundStationRansomware')
        .filter((kind) => !(kind.remainingCapacityFraction && kind.remainingCapacityFraction > 0))
        .map((kind) => kind.nodeId),
      ...this.incidentsOfType('managementPlaneCompromise').flatMap((kind) => this.wipedTerminals(kind.terminalNodeIds, kind.fractionWiped)),
    ]);
    const unpoweredSites = new Set(this.incidentsOfType('sitePowerLoss').map((kind) => kind.siteId));
    return new Set(
      this.scenario.groundNodes.filter((node) => node.enabled && !outages.has(node.id) && !unpoweredSites.has(node.siteId)).map((node) => node.id),
    );
  }

  private propagateSatellites(): void {
    const unixMs = this.unixMs();
    this.satellitePositions = new Map();
    this.satelliteStates = [];
    for (const satellite of this.scenario.satellites) {
      const result = propagateOrbitEcef(satellite.orbit, unixMs);
      if (!result.ecefM) {
        // No position means no geometry: the satellite cannot form links or contribute
        // to visibility. The failure is logged once, never replaced by a guessed position.
        if (!this.propagationFailures.has(satellite.id)) {
          this.propagationFailures.add(satellite.id);
          this.logEntry('engine', `${satellite.id}: propagation failed — ${result.error ?? 'unknown error'}; excluded from geometry`);
        }
        continue;
      }
      this.satellitePositions.set(satellite.id, result.ecefM);
      this.satelliteStates.push({ id: satellite.id, ecefM: result.ecefM, geodetic: ecefToGeodetic(result.ecefM) });
    }
  }

  private conditionFacts(operational: ReadonlySet<string>, timingKnown: boolean): ConditionFacts {
    const unpoweredSites = new Set(this.incidentsOfType('sitePowerLoss').map((kind) => kind.siteId));
    return {
      nodeOperational: (nodeId) => operational.has(nodeId),
      terrestrialLinkUp: (linkId) => this.linksById.get(linkId)?.eligible === true,
      timingUncertaintyNs: (receiverId) =>
        timingKnown ? (this.timingStates.find((state) => state.receiverId === receiverId)?.estimatedUncertaintyNs ?? null) : null,
      identityTrusted: (identityId) => this.registry.statusOf(identityId) === 'trusted',
      sitePowered: (siteId) => !unpoweredSites.has(siteId),
    };
  }

  /** Re-evaluates the complete network, timing and dependency state at the current time. */
  private recompute(): void {
    this.propagateSatellites();
    const operational = this.operationalNodeIds();
    this.links = evaluateLinks(this.scenario.groundNodes, this.scenario.satellites, this.scenario.terrestrialLinks, {
      unixMs: this.unixMs(),
      environment: this.scenario.environment,
      satellitePositions: this.satellitePositions,
      operationalNodeIds: operational,
      failedSatelliteIds: new Set(this.incidentsOfType('satelliteFailure').map((kind) => kind.satelliteId)),
      cutTerrestrialLinkIds: new Set(this.incidentsOfType('terrestrialLinkCut').map((kind) => kind.linkId)),
      horizonMasks: this.horizonMasks,
    });
    this.applyDegradations();
    this.applyTrafficFloods();
    this.applyRangeRates();
    this.linksById = new Map(this.links.map((link) => [link.id, link]));

    for (const decision of this.antennas.update(this.nowMs, this.scenario.groundNodes, this.links)) {
      const record = decision.record;
      if (decision.previousLinkId) record.interruptedAttemptIds = this.attemptsUsingLink(decision.previousLinkId);
      this.handovers.push(record);
      this.logEntry('communication', `Handover ${record.nodeId}: ${record.fromLinkId ?? '—'} → ${record.toLinkId ?? 'none'} (${record.reason})`);
    }
    for (const activationMs of this.antennas.pendingActivationTimes(this.nowMs)) {
      if (!this.scheduledActivationTimes.has(activationMs)) {
        this.scheduledActivationTimes.add(activationMs);
        this.queue.push(activationMs, EVENT_RANK.tick, { type: 'tick', reason: 'handover-complete' });
      }
    }

    // Pass 1: conditions without timing (timing references depend on them).
    const baseConditions = evaluateConditions(this.scenario.conditions, this.conditionFacts(operational, false));
    this.updateTiming(operational, baseConditions);
    this.conditionResults = evaluateConditions(this.scenario.conditions, this.conditionFacts(operational, true));
    this.logEnvironmentChanges();
  }

  private updateTiming(operational: ReadonlySet<string>, conditions: Map<string, ConditionResult>): void {
    const unixMs = this.unixMs();
    const navigation = this.scenario.satellites
      .filter((satellite) => satellite.role === 'navigation' && satellite.enabled)
      .map((satellite) => ({
        id: satellite.id,
        svid: satellite.orbit.kind === 'galileo-almanac' ? satellite.orbit.svid : Number(/(\d+)$/.exec(satellite.id)?.[1] ?? 0),
        ecefM: this.satellitePositions.get(satellite.id),
      }))
      .filter((satellite): satellite is { id: string; svid: number; ecefM: Vector3 } => satellite.ecefM !== undefined);
    const geometrySource = this.scenario.satellites.find((satellite) => satellite.role === 'navigation')?.provenance ?? 'Unknown';
    const health = officialGalileoHealthAt(this.datasets, unixMs);
    const lostReferences = this.incidentsOfType('timingReferenceLoss');
    const degradations = this.incidentsOfType('receiverDegradation');
    const jamming = this.incidentsOfType('gnssJamming');
    const spoofing = this.incidentsOfType('gnssSpoofing');

    this.timingStates = this.scenario.timingReceivers.map((receiver) => {
      const node = this.groundNode(receiver.nodeId);
      const recorded = this.datasets.receiverObservations ? recordedSvidsAt(this.datasets.receiverObservations, unixMs, 30_000) : null;
      const jammed = jamming.some(
        (kind) => greatCircleKm(node.position.latitudeDeg, node.position.longitudeDeg, kind.latitudeDeg, kind.longitudeDeg) <= kind.radiusKm,
      );
      const spoof = spoofing.find((kind) => kind.receiverId === receiver.id) ?? null;
      // Meaconing re-broadcasts authentic navigation data: OSNMA tags stay valid, only timing cross-checks can tell.
      const osnmaAlarm = this.updateOsnma(receiver.id, spoof !== null && spoof.method !== 'meaconing');
      const crossCheckAlarm = spoof !== null && this.crossCheckAlarmSinceMs.has(receiver.id);
      if (!spoof) this.crossCheckAlarmSinceMs.delete(receiver.id);
      // Forged signals are discarded once OSNMA verification fails (one subframe late) or the GNSS time
      // disagrees with an independent reference: no usable Galileo signal while the attack lasts.
      const spoofRejected = spoof !== null && (osnmaAlarm || crossCheckAlarm);
      const suppressedCount =
        jammed || spoofRejected
          ? 1_000
          : degradations.filter((kind) => kind.receiverId === receiver.id).reduce((sum, kind) => sum + kind.suppressedSatelliteCount, 0);
      const galileo = assessGalileoReception({
        receiverPosition: node.position,
        elevationMaskDeg: receiver.galileoElevationMaskDeg,
        satellites: navigation,
        geometrySource,
        officialHealth: health,
        recordedSvids: recorded,
        suppressedSatelliteCount: suppressedCount,
        suppressionRank: (satelliteId) => hashToUnit(satelliteId, this.scenario.seed),
      });
      if (jammed) galileo.classification.evidence.push('synthetic GNSS jamming area covers the receiver');
      if (spoofRejected) {
        const osnmaState = this.osnma.get(receiver.id);
        galileo.classification = {
          kind: 'Authentication failure — spoofing suspected',
          evidence: [
            ...galileo.classification.evidence,
            osnmaAlarm && osnmaState?.last
              ? `OSNMA subframe ${osnmaState.last.subframeIndex}: ${osnmaState.last.detail} (synthetic spoofing incident)`
              : 'Galileo time disagrees with the independent time reference beyond 3 sigma (synthetic spoofing incident)',
          ],
          limitations: ['OSNMA simplified: one HMAC-SHA-256 tag per 30 s subframe, Ed25519-signed chain root, no MACK layout or tag truncation'],
        };
      }
      const references: TimingReferenceState[] = receiver.references.map((reference) => {
        if (!reference.enabled) return { id: reference.id, available: false, reason: 'not configured in this variant' };
        if (lostReferences.some((kind) => kind.receiverId === receiver.id && kind.referenceId === reference.id)) {
          return { id: reference.id, available: false, reason: 'reference loss incident' };
        }
        if (!operational.has(receiver.nodeId)) return { id: reference.id, available: false, reason: `${receiver.nodeId} not operational` };
        if (reference.requiresConditionId) {
          const condition = conditions.get(reference.requiresConditionId);
          if (condition?.satisfied !== true)
            return { id: reference.id, available: false, reason: `${reference.requiresConditionId}: ${condition?.explanation ?? 'unknown'}` };
        }
        if (reference.kind === 'gnss-galileo') {
          const observed = galileo.observedSatelliteIds.length;
          return observed >= receiver.minimumGalileoSatellites
            ? { id: reference.id, available: true, reason: `${observed} Galileo satellites observed` }
            : { id: reference.id, available: false, reason: `${observed} observed < ${receiver.minimumGalileoSatellites} required` };
        }
        return { id: reference.id, available: true, reason: 'available' };
      });
      const model = this.timingModels.get(receiver.id);
      if (!model) throw new Error(`No timing model for ${receiver.id}`);
      const evaluation = model.update(this.nowMs, references);
      if (evaluation.transition) this.logEntry('timing', evaluation.transition);
      // Undetected spoofing: the receiver stays locked to forged GNSS time while its real error grows.
      const lockedToGnss =
        evaluation.mode === 'locked' && receiver.references.find((reference) => reference.id === evaluation.selectedReferenceId)?.kind === 'gnss-galileo';
      const spoofingUndetected = spoof !== null && !spoofRejected && lockedToGnss;
      const spoofStart = spoofingUndetected ? (this.spoofingStartMs.get(receiver.id) ?? this.nowMs) : null;
      if (spoofStart === null) this.spoofingStartMs.delete(receiver.id);
      else if (!this.spoofingStartMs.has(receiver.id)) {
        this.spoofingStartMs.set(receiver.id, spoofStart);
        this.logEntry(
          'security',
          spoof?.method === 'meaconing'
            ? `${receiver.id}: replayed authentic Galileo signals accepted${receiver.osnmaEnabled ? ' (they pass OSNMA)' : ''} — receiver reports lock while its time drifts`
            : `${receiver.id}: forged Galileo signals accepted (no OSNMA) — receiver reports lock while its time drifts`,
        );
      }
      const trueErrorNs =
        evaluation.estimatedUncertaintyNs === null
          ? null
          : spoofStart !== null && spoof
            ? evaluation.estimatedUncertaintyNs + (spoof.timeErrorRateNsPerS * (this.nowMs - spoofStart)) / 1000
            : evaluation.estimatedUncertaintyNs;
      // Cross-check: with an independent reference available, a GNSS/independent time difference beyond
      // 3 sigma of their combined uncertainty flags the GNSS time (takes effect from the next evaluation).
      if (spoofStart !== null && spoof && !this.crossCheckAlarmSinceMs.has(receiver.id)) {
        const gnss = receiver.references.find((reference) => reference.kind === 'gnss-galileo');
        const independent = receiver.references.find(
          (reference) => reference.kind !== 'gnss-galileo' && references.find((state) => state.id === reference.id)?.available,
        );
        const dragNs = (spoof.timeErrorRateNsPerS * (this.nowMs - spoofStart)) / 1000;
        if (gnss && independent && dragNs > 3 * Math.hypot(gnss.lockedUncertaintyNs, independent.lockedUncertaintyNs)) {
          this.crossCheckAlarmSinceMs.set(receiver.id, this.nowMs);
          this.logEntry(
            'security',
            `${receiver.id}: Galileo time differs from ${independent.id} by ${dragNs.toFixed(0)} ns (> 3 sigma) — GNSS rejected, spoofing suspected`,
          );
        }
      }
      const samples = this.timingSamples.get(receiver.id) ?? [];
      const lastSample = samples.at(-1);
      if (lastSample?.timeMs === this.nowMs) samples.pop();
      samples.push({ timeMs: this.nowMs, mode: evaluation.mode, uncertaintyNs: evaluation.estimatedUncertaintyNs, trueErrorNs });
      this.timingSamples.set(receiver.id, samples);
      return {
        receiverId: receiver.id,
        mode: evaluation.mode,
        selectedReferenceId: evaluation.selectedReferenceId,
        holdoverStartedAtMs: evaluation.holdoverStartedAtMs,
        estimatedUncertaintyNs: evaluation.estimatedUncertaintyNs,
        trueTimeErrorNs: trueErrorNs,
        spoofingUndetected,
        references,
        galileo,
      };
    });
  }

  /**
   * Advances the receiver's OSNMA processing: at every 30 s subframe boundary the genuine broadcaster
   * produces subframe i (forged by the spoofer if the attack was active during it) and the verifier
   * authenticates subframe i-1 with the key just disclosed. Returns whether the alarm is raised.
   */
  private updateOsnma(receiverId: string, spoofActive: boolean): boolean {
    const state = this.osnma.get(receiverId);
    if (!state) return false;
    if (spoofActive) state.forgedInWindow = true;
    while (this.nowMs >= state.nextIndex * OSNMA_SUBFRAME_MS) {
      const index = state.nextIndex++;
      const genuine = state.broadcaster.subframe(index, `${receiverId}|GST=${index * 30}s|ephemeris+clock`);
      const received = state.forgedInWindow ? forgeSubframe(genuine, `${receiverId}|GST=${index * 30}s|FORGED clock correction`) : genuine;
      state.forgedInWindow = spoofActive;
      const verification = state.verifier.receive(received);
      if (!verification) continue;
      state.last = verification;
      if (verification.result !== 'authenticated' && state.alarmSinceMs === null) {
        state.alarmSinceMs = this.nowMs;
        this.logEntry('security', `${receiverId}: OSNMA subframe ${verification.subframeIndex} — ${verification.detail}; Galileo signals rejected`);
      } else if (verification.result === 'authenticated' && state.alarmSinceMs !== null && !spoofActive) {
        state.alarmSinceMs = null;
        this.logEntry('security', `${receiverId}: OSNMA subframe ${verification.subframeIndex} authenticated again; alarm cleared`);
      }
    }
    return state.alarmSinceMs !== null;
  }

  /**
   * Range rate from consecutive geometry evaluations and the resulting Doppler shift of the
   * downlink carrier (f_D = −f·ṙ/c). Exact to first order for the 1 s evaluation step.
   */
  private applyRangeRates(): void {
    const next: typeof this.previousRanges = new Map();
    for (const link of this.links) {
      if (link.kind === 'terrestrial') continue;
      const previous = this.previousRanges.get(link.id);
      if (previous && this.nowMs > previous.timeMs) {
        link.rangeRateMps = (link.rangeM - previous.rangeM) / ((this.nowMs - previous.timeMs) / 1000);
        const downlinkGHz = link.reverse.frequencyGHz;
        link.dopplerShiftHz = downlinkGHz === null ? null : (-downlinkGHz * 1e9 * link.rangeRateMps) / 299_792_458;
        next.set(link.id, { rangeM: link.rangeM, timeMs: this.nowMs, rangeRateMps: link.rangeRateMps, dopplerShiftHz: link.dopplerShiftHz });
      } else if (previous) {
        // Re-evaluation at the same instant (e.g. handover completion): keep the last estimate.
        link.rangeRateMps = previous.rangeRateMps;
        link.dopplerShiftHz = previous.dopplerShiftHz;
        next.set(link.id, previous);
      } else {
        next.set(link.id, { rangeM: link.rangeM, timeMs: this.nowMs, rangeRateMps: null, dopplerShiftHz: null });
      }
    }
    this.previousRanges = next;
  }

  /** Volumetric floods consume capacity on every link of the targeted node, in both directions. */
  /** Deterministic subset (by seeded hash) of the terminals a partial compromise wipes; at least one. */
  // ---- Threat effects on the network (partial attacks, floods) and environment logging -------------------------

  private wipedTerminals(terminalNodeIds: string[], fraction: number | undefined): string[] {
    if (fraction === undefined || fraction >= 1) return terminalNodeIds;
    const count = Math.max(1, Math.round(terminalNodeIds.length * fraction));
    return [...terminalNodeIds].sort((a, b) => hashToUnit(a, this.scenario.seed) - hashToUnit(b, this.scenario.seed)).slice(0, count);
  }

  /** Partial ransomware: every link of the station keeps only the stated share of its capacity. */
  private applyDegradations(): void {
    for (const attack of this.incidentsOfType('groundStationRansomware')) {
      const share = attack.remainingCapacityFraction;
      if (!share || share <= 0) continue;
      for (const link of this.links) {
        if (link.nodeAId !== attack.nodeId && link.nodeBId !== attack.nodeId) continue;
        for (const direction of [link.forward, link.reverse]) direction.capacityBitsPerSecond *= share;
        link.reasons = [...link.reasons, `ransomware at ${attack.nodeId}: ${(share * 100).toFixed(0)} % of capacity left`];
      }
    }
  }

  private applyTrafficFloods(): void {
    for (const flood of this.incidentsOfType('trafficFlood')) {
      for (const link of this.links) {
        if (link.nodeAId !== flood.nodeId && link.nodeBId !== flood.nodeId) continue;
        for (const direction of [link.forward, link.reverse]) {
          direction.capacityBitsPerSecond = Math.max(0, direction.capacityBitsPerSecond - flood.offeredLoadBitsPerSecond);
        }
        const reason = `flood load ${(flood.offeredLoadBitsPerSecond / 1e6).toFixed(0)} Mbit/s on ${flood.nodeId}`;
        const exhausted = link.forward.capacityBitsPerSecond === 0 && link.reverse.capacityBitsPerSecond === 0;
        if (exhausted) link.eligible = false;
        link.reasons = exhausted ? [...link.reasons.filter((text) => text !== 'eligible'), `${reason}: capacity exhausted`] : [...link.reasons, reason];
      }
    }
  }

  private logEnvironmentChanges(): void {
    if (!this.scenario.environment.enabled) return;
    for (const series of this.scenario.environment.precipitation) {
      const lookup = lookupPrecipitation(this.scenario.environment, series.siteNodeId, this.unixMs());
      const rate = lookup?.representativeRateMmPerHour ?? null;
      if (this.lastRainRates.get(series.siteNodeId) !== rate) {
        this.lastRainRates.set(series.siteNodeId, rate);
        this.logEntry(
          'environment',
          `${series.siteNodeId}: representative rain rate ${rate === null ? 'no data' : `${rate.toFixed(1)} mm/h`} (${series.provenance}, ${series.sourceId})`,
        );
      }
    }
  }

  private attemptsUsingLink(linkId: string): string[] {
    const ids: string[] = [];
    for (const record of this.messages.values()) {
      if (record.status !== 'in-flight') continue;
      for (const attempt of record.attempts) {
        if (attempt.outcome !== 'in-flight') continue;
        const remaining = attempt.routeLinkIds.slice(attempt.hops.filter((hop) => hop.status === 'delivered').length);
        if (remaining.includes(linkId)) ids.push(attempt.id);
      }
    }
    return ids;
  }

  private nodeKinds(): Map<string, GroundNodeKind | 'satellite'> {
    const kinds = new Map<string, GroundNodeKind | 'satellite'>();
    for (const node of this.scenario.groundNodes) kinds.set(node.id, node.kind);
    for (const satellite of this.scenario.satellites) kinds.set(satellite.id, 'satellite');
    return kinds;
  }

  private routingContext(atMs: number): RoutingContext {
    return { links: this.links, nodeKinds: this.nodeKinds(), operationalNodeIds: this.operationalNodeIds(), busyUntilMs: this.busyUntil, nowMs: atMs };
  }

  // ---- Service sampling, tracing and logging -------------------------------------------------------------------

  private sampleServices(): void {
    for (const service of this.scenario.services) {
      const bits = (service.payloadBytes + 200 + this.scenario.routingEnvelopeBytes) * 8;
      const route = findRoute(this.routingContext(this.nowMs), service.sourceNodeId, service.destinationNodeId, bits);
      const eligibility = service.eligibilityConditionId ? (this.conditionResults.get(service.eligibilityConditionId)?.satisfied ?? null) : true;
      const samples = this.availabilitySamples.get(service.id) ?? [];
      samples.push({
        timeMs: this.nowMs,
        routeExists: route !== null,
        serviceEligible: eligibility,
        bottleneckCapacityBitsPerSecond: route?.bottleneckCapacityBitsPerSecond ?? 0,
      });
      this.availabilitySamples.set(service.id, samples);
    }
  }

  // ------------------------------------------------------------ messaging

  private sessionFor(service: ServiceFlow): Session {
    return sessionFor(this.factory, service.senderIdentityId, service.recipientIdentityId);
  }

  private addTrace(
    kind: TraceEventKind,
    record: MessageRecord,
    summary: string,
    extra: Partial<Pick<TraceEvent, 'attemptId' | 'nodeId' | 'linkId' | 'details'>> = {},
    atMs = this.nowMs,
  ): void {
    if (this.trace.length >= MAX_TRACE_EVENTS) this.trace.shift();
    this.trace.push({
      sequence: ++this.traceCounter,
      simTimeMs: atMs,
      kind,
      messageId: record.id,
      attemptId: extra.attemptId ?? null,
      nodeId: extra.nodeId ?? null,
      linkId: extra.linkId ?? null,
      summary,
      details: extra.details ?? {},
    });
  }

  private logEntry(category: LogEntry['category'], message: string): void {
    if (this.log.length >= MAX_LOG_ENTRIES) this.log.shift();
    this.log.push({ simTimeMs: this.nowMs, category, message });
  }

  // ---- Message lifecycle: create → protect → route → hops → verify → accept / reject / drop --------------------

  private handleSend(serviceId: string, fixture: FixtureKind | null, recurring: boolean): void {
    const service = this.scenario.services.find((candidate) => candidate.id === serviceId);
    if (!service) return;
    if (recurring) {
      const next = this.nowMs + service.intervalMs;
      if (next <= service.endS * 1000) this.queue.push(next, EVENT_RANK.send, { type: 'send', serviceId, fixture: null, recurring: true });
    }
    if (fixture === null) this.sendHandshakeIfNeeded(service);
    const messageId = `M${String(++this.messageCounter).padStart(5, '0')}`;
    const record: MessageRecord = {
      id: messageId,
      serviceId,
      sourceNodeId: service.sourceNodeId,
      destinationNodeId: service.destinationNodeId,
      createdAtMs: this.nowMs,
      deadlineAtMs: this.nowMs + service.deadlineMs,
      status: 'created',
      statusReason: '',
      cryptoProfile: this.scenario.cryptoProfile,
      fixture,
      payloadBytes: service.payloadBytes,
      protectedBytes: 0,
      transmittedBytes: 0,
      cryptographicOverheadBytes: 0,
      attempts: [],
      processing: [],
      headers: [],
      security: [],
      bytesHex: '',
      completedAtMs: null,
      queuedDurationMs: 0,
    };
    this.messages.set(messageId, record);
    this.addTrace(
      'message-created',
      record,
      `${service.name}: ${service.payloadBytes} B from ${service.sourceNodeId} to ${service.destinationNodeId}${fixture ? ` [fixture: ${fixture}]` : ''}`,
    );

    if (fixture === null) {
      const sender = this.registry.get(service.senderIdentityId);
      const policy = sender && sender.status === 'trusted' && sender.permittedServiceIds.has(service.id);
      this.addTrace(
        'identity-evaluated',
        record,
        policy
          ? `${service.senderIdentityId} trusted for ${service.id}`
          : `${service.senderIdentityId} may not originate ${service.id} (status ${this.registry.statusOf(service.senderIdentityId)})`,
        { nodeId: service.sourceNodeId, details: { result: Boolean(policy) } },
      );
      if (!policy) {
        this.finish(record, 'blocked', 'Source identity policy refused origination');
        return;
      }
      if (service.eligibilityConditionId) {
        const condition = this.conditionResults.get(service.eligibilityConditionId);
        const eligible = condition?.satisfied === true;
        this.addTrace('service-evaluated', record, `${service.eligibilityConditionId}: ${condition?.explanation ?? 'unknown'}`, {
          nodeId: service.sourceNodeId,
          details: { result: eligible },
        });
        if (!eligible) {
          this.finish(record, 'blocked', `Service not eligible: ${condition?.explanation ?? 'unknown'}`);
          return;
        }
      } else {
        this.addTrace('service-evaluated', record, 'No eligibility condition configured', { nodeId: service.sourceNodeId, details: { result: true } });
      }
    } else {
      this.addTrace('identity-evaluated', record, 'Source-side policy bypassed: fixture represents a rogue or compromised endpoint', {
        nodeId: service.sourceNodeId,
        details: { fixture },
      });
    }

    let content: { plaintext: Buffer; payloadType: string } | null = null;
    if (service.payloadSource === 'copernicus-catalogue') {
      const catalogue = this.datasets.catalogue;
      if (!catalogue) {
        record.processing.push({
          operation: 'Payload source',
          result: 'ok',
          measuredMs: 0,
          detail: 'Copernicus catalogue not loaded (run npm run fetch-catalogue): synthetic placeholder payload, file integrity Unknown',
        });
      } else if (!catalogue.matches) {
        // Ingestion boundary: a local file that does not match the publisher's digest is never sent.
        this.logEntry('security', `${record.id}: ${catalogue.fileName} refused at ingestion — SHA-256 differs from the published digest`);
        this.finish(
          record,
          'blocked',
          `Ingestion integrity check failed: ${catalogue.fileName} SHA-256 ${catalogue.calculatedSha256.slice(0, 12)}… ≠ published ${catalogue.publishedSha256.slice(0, 12)}…`,
        );
        return;
      } else {
        const count = chunkCount(catalogue.bytes.length, service.payloadBytes);
        const cursor = this.fileChunkCursor.get(service.id) ?? 0;
        // A fixture re-uses the current chunk without consuming it: the next genuine message carries it.
        if (fixture === null) this.fileChunkCursor.set(service.id, cursor + 1);
        const index = cursor % count;
        const header = {
          fileName: catalogue.fileName,
          transferId: `${service.id}-T${Math.floor(cursor / count) + 1}`,
          index,
          count,
          totalBytes: catalogue.bytes.length,
          publishedSha256: catalogue.publishedSha256,
        };
        content = { plaintext: encodeFileChunk(header, chunkOf(catalogue.bytes, index, service.payloadBytes)), payloadType: FILE_CHUNK_PAYLOAD_TYPE };
        record.payloadBytes = content.plaintext.length;
        record.processing.push({
          operation: 'Payload source',
          result: 'ok',
          measuredMs: 0,
          detail: `${catalogue.fileName} chunk ${index + 1}/${count} of transfer ${header.transferId} (${chunkOf(catalogue.bytes, index, service.payloadBytes).length} B of ${catalogue.bytes.length} B, real Copernicus CSV Catalogue bytes)`,
        });
      }
    }
    const built = buildMessage(this.factory, service, messageId, this.nowMs, fixture, content);
    const session = this.factory.sessions.get(built.header.sessionId);
    record.processing.push(...built.processing);
    record.headers = headerView(built.header, this.scenario.cryptoProfile);
    record.protectedBytes = built.bytes.length;
    record.transmittedBytes = built.bytes.length + this.scenario.routingEnvelopeBytes;
    record.cryptographicOverheadBytes = built.cryptographicOverheadBytes;
    record.bytesHex = built.bytes.toString('hex');
    this.messageBytes.set(messageId, built.bytes);
    this.addTrace('session-selected', record, session ? `${session.id} (${session.profile}, locally provisioned)` : `session ${built.header.sessionId}`, {
      nodeId: service.sourceNodeId,
    });
    for (const step of built.processing) {
      this.addTrace(step.operation.includes('sign') ? 'message-signed' : 'payload-encrypted', record, `${step.operation}: ${step.detail}`, {
        nodeId: service.sourceNodeId,
        details: { measuredMs: Number(step.measuredMs.toFixed(4)) },
      });
    }
    this.addTrace(
      'packet-serialized',
      record,
      `MNRV v1: ${record.protectedBytes} B protected + ${this.scenario.routingEnvelopeBytes} B routing envelope${built.fixtureNote ? ` — ${built.fixtureNote}` : ''}`,
      { nodeId: service.sourceNodeId, details: { protectedBytes: record.protectedBytes, overheadBytes: record.cryptographicOverheadBytes } },
    );
    const processingDelay = this.scenario.modelledCryptoProcessingMs[this.scenario.cryptoProfile].protect;
    this.startAttempt(record, service.sourceNodeId, this.nowMs + processingDelay, true);
  }

  /**
   * Puts the session's key-establishment message (X25519 public key, ML-KEM-768 ciphertext or both, at
   * their real encoded sizes) on the network once per session, competing for capacity like any packet.
   * The keys themselves are still derived locally, so data traffic does not wait for it.
   */
  private sendHandshakeIfNeeded(service: ServiceFlow): void {
    const session = this.sessionFor(service);
    if (this.handshakeSessions.has(session.id)) return;
    this.handshakeSessions.add(session.id);
    const messageId = `H${String(++this.handshakeCounter).padStart(4, '0')}`;
    const record: MessageRecord = {
      id: messageId,
      serviceId: service.id,
      sourceNodeId: service.sourceNodeId,
      destinationNodeId: service.destinationNodeId,
      createdAtMs: this.nowMs,
      deadlineAtMs: this.nowMs + service.deadlineMs,
      status: 'created',
      statusReason: '',
      cryptoProfile: this.scenario.cryptoProfile,
      fixture: null,
      payloadBytes: session.keyEstablishmentMessageBytes,
      protectedBytes: session.keyEstablishmentMessageBytes,
      transmittedBytes: session.keyEstablishmentMessageBytes + this.scenario.routingEnvelopeBytes,
      cryptographicOverheadBytes: session.keyEstablishmentMessageBytes,
      attempts: [],
      processing: [],
      headers: [],
      security: [],
      bytesHex: '',
      completedAtMs: null,
      queuedDurationMs: 0,
      handshake: true,
    };
    this.messages.set(messageId, record);
    this.addTrace(
      'message-created',
      record,
      `Key establishment for ${session.id} (${session.profile}): ${session.keyEstablishmentMessageBytes} B from ${service.sourceNodeId} to ${service.destinationNodeId}`,
    );
    this.startAttempt(record, service.sourceNodeId, this.nowMs, true);
  }

  private service(record: MessageRecord): ServiceFlow {
    const service = this.scenario.services.find((candidate) => candidate.id === record.serviceId);
    if (!service) throw new Error(`Unknown service ${record.serviceId}`);
    return service;
  }

  private startAttempt(record: MessageRecord, fromNodeId: string, atMs: number, traceNoRoute: boolean): boolean {
    const service = this.service(record);
    const bits = record.transmittedBytes * 8;
    const route = findRoute(this.routingContext(atMs), fromNodeId, record.destinationNodeId, bits);
    if (!route) {
      if (traceNoRoute) this.addTrace('no-route', record, `No eligible route from ${fromNodeId} to ${record.destinationNodeId}`, { nodeId: fromNodeId });
      if (service.noRoutePolicy === 'queue' && service.maxQueueMs > 0) {
        if (!this.queued.has(record.id)) {
          this.queued.set(record.id, { nodeId: fromNodeId, sinceMs: this.nowMs });
          record.status = 'queued';
          record.statusReason = `Queued at ${fromNodeId} (max ${service.maxQueueMs} ms)`;
          this.addTrace('queued', record, record.statusReason, { nodeId: fromNodeId });
        }
      } else {
        this.finish(record, 'dropped', `No route from ${fromNodeId} and service policy is fail`);
      }
      return false;
    }
    const attemptId = `${record.id}.A${++this.attemptCounter}`;
    record.attempts.push({ id: attemptId, messageId: record.id, startedAtMs: atMs, fromNodeId, routeLinkIds: route.linkIds, hops: [], outcome: 'in-flight' });
    this.attemptOwner.set(attemptId, record);
    record.status = 'in-flight';
    record.statusReason = '';
    this.addTrace(
      'route-calculated',
      record,
      `${route.nodeIds.join(' → ')} (est. ${route.estimatedDelayMs.toFixed(2)} ms, bottleneck ${(route.bottleneckCapacityBitsPerSecond / 1e6).toFixed(2)} Mbit/s)`,
      {
        attemptId,
        nodeId: fromNodeId,
        details: { links: route.linkIds.join(' | '), estimatedDelayMs: Number(route.estimatedDelayMs.toFixed(3)) },
      },
    );
    this.queue.push(atMs, EVENT_RANK['hop-start'], { type: 'hop-start', attemptId, hopIndex: 0 });
    return true;
  }

  private handleHopStart(attemptId: string, hopIndex: number): void {
    const record = this.attemptOwner.get(attemptId);
    const attempt = record?.attempts.find((candidate) => candidate.id === attemptId);
    if (!record || !attempt) return;
    const linkId = attempt.routeLinkIds[hopIndex];
    if (linkId === undefined) return;
    const fromId = hopIndex === 0 ? attempt.fromNodeId : (attempt.hops[hopIndex - 1]?.toId ?? attempt.fromNodeId);
    const link = this.linksById.get(linkId);
    const capacity = link ? capacityTowards(link, fromId) : 0;
    if (!link || !link.active || capacity <= 0) {
      const reason = !link
        ? 'link no longer exists (geometry)'
        : !link.active
          ? `link not active: ${link.reasons.filter((text) => text !== 'eligible').join('; ') || 'handover'}`
          : 'no capacity in this direction';
      attempt.outcome = 'interrupted';
      this.addTrace('hop-interrupted', record, `${linkId}: ${reason}`, { attemptId, nodeId: fromId, linkId });
      this.addTrace('reroute', record, `Re-routing from ${fromId}`, { attemptId, nodeId: fromId });
      this.startAttempt(record, fromId, this.nowMs, true);
      return;
    }
    const toId = link.nodeAId === fromId ? link.nodeBId : link.nodeAId;
    const edge = { link, fromId, toId, capacityBitsPerSecond: capacity };
    const delay = hopDelayMs(edge, record.transmittedBytes * 8, this.nowMs, this.busyUntil);
    const startMs = this.nowMs + delay.queueingMs;
    this.busyUntil.set(directedLinkKey(link.id, fromId), startMs + delay.transmissionMs);
    const arrivalMs = startMs + delay.transmissionMs + delay.propagationMs;
    const metrics = directionMetrics(link, fromId);
    const hop: HopRecord = {
      linkId: link.id,
      fromId,
      toId,
      linkKind: link.kind,
      band: link.band,
      startMs,
      queueingDelayMs: delay.queueingMs,
      transmissionDelayMs: delay.transmissionMs,
      propagationDelayMs: delay.propagationMs,
      arrivalMs,
      capacityBitsPerSecond: capacity,
      rangeM: link.rangeM,
      elevationDeg: link.elevationDeg,
      esN0Db: metrics.esN0Db,
      marginDb: metrics.marginDb,
      rainAttenuationDb: metrics.rainAttenuationDb,
      modcodId: metrics.modcodId,
      status: 'scheduled',
    };
    attempt.hops[hopIndex] = hop;
    const stage =
      link.kind === 'terrestrial'
        ? 'Terrestrial forwarding'
        : link.kind === 'inter-satellite'
          ? 'Inter-satellite forwarding'
          : this.nodeKinds().get(fromId) === 'satellite'
            ? 'Satellite downlink'
            : 'Satellite uplink';
    this.addTrace('hop-transmit', record, `${stage} ${fromId} → ${toId} via ${link.id}`, {
      attemptId,
      nodeId: fromId,
      linkId: link.id,
      details: {
        stage,
        band: link.band,
        modcod: metrics.modcodId,
        capacityMbps: Number((capacity / 1e6).toFixed(3)),
        queueingMs: Number(delay.queueingMs.toFixed(4)),
        transmissionMs: Number(delay.transmissionMs.toFixed(4)),
        propagationMs: Number(delay.propagationMs.toFixed(4)),
        rangeKm: Number((link.rangeM / 1000).toFixed(1)),
        elevationDeg: link.elevationDeg === null ? null : Number(link.elevationDeg.toFixed(2)),
        esN0Db: metrics.esN0Db === null ? null : Number(metrics.esN0Db.toFixed(2)),
        rainAttenuationDb: metrics.rainAttenuationDb === null ? null : Number(metrics.rainAttenuationDb.toFixed(2)),
      },
    });
    this.queue.push(arrivalMs, EVENT_RANK['hop-arrive'], { type: 'hop-arrive', attemptId, hopIndex });
  }

  private handleHopArrive(attemptId: string, hopIndex: number): void {
    const record = this.attemptOwner.get(attemptId);
    const attempt = record?.attempts.find((candidate) => candidate.id === attemptId);
    const hop = attempt?.hops[hopIndex];
    if (!record || !attempt || !hop || attempt.outcome !== 'in-flight') return;
    // A link that dropped while the packet was on it (geometry, outage, handover) loses the packet:
    // the sender still holds it and re-routes.
    const link = this.linksById.get(hop.linkId);
    if (!link || !link.active || !link.eligible) {
      hop.status = 'interrupted';
      attempt.outcome = 'interrupted';
      this.addTrace(
        'hop-interrupted',
        record,
        `${hop.linkId} lost during transmission (${!link ? 'link gone' : !link.active ? 'antenna reassigned' : 'no longer eligible'})`,
        {
          attemptId,
          nodeId: hop.fromId,
          linkId: hop.linkId,
        },
      );
      this.addTrace('reroute', record, `Re-routing from ${hop.fromId}`, { attemptId, nodeId: hop.fromId });
      this.startAttempt(record, hop.fromId, this.nowMs, true);
      return;
    }
    hop.status = 'delivered';
    const kind = this.nodeKinds().get(hop.toId);
    const stage = kind === 'satellite' ? 'Satellite reception' : kind === 'gateway' ? 'Ground gateway reception' : 'Reception';
    this.addTrace('hop-received', record, `${stage} at ${hop.toId}`, { attemptId, nodeId: hop.toId, linkId: hop.linkId });
    if (hopIndex + 1 < attempt.routeLinkIds.length) {
      this.queue.push(this.nowMs, EVENT_RANK['hop-start'], { type: 'hop-start', attemptId, hopIndex: hopIndex + 1 });
      return;
    }
    attempt.outcome = 'arrived';
    this.verifyAtDestination(record, attemptId);
  }

  private verifyAtDestination(record: MessageRecord, attemptId: string): void {
    if (record.handshake) {
      record.completedAtMs = this.nowMs;
      this.logEntry(
        'security',
        `${record.id}: key-establishment message (${record.payloadBytes} B, ${record.cryptoProfile}) delivered in ${(this.nowMs - record.createdAtMs).toFixed(1)} ms`,
      );
      this.finish(record, 'accepted', 'Key-establishment material delivered', this.nowMs, attemptId);
      return;
    }
    const service = this.service(record);
    const bytes = this.messageBytes.get(record.id);
    if (!bytes) throw new Error(`Bytes for ${record.id} missing`);
    let replayWindows = this.replayWindowsByRecipient.get(service.recipientIdentityId);
    if (!replayWindows) {
      replayWindows = new Map();
      this.replayWindowsByRecipient.set(service.recipientIdentityId, replayWindows);
    }
    const result = verifyProtectedMessage(bytes, {
      recipientIdentityId: service.recipientIdentityId,
      registry: this.registry,
      sessions: this.factory.sessions,
      replayWindows,
    });
    record.security = result.security;
    record.processing.push(...result.processing);
    const verifyDelay = this.scenario.modelledCryptoProcessingMs[this.scenario.cryptoProfile].verify;
    const completedAt = this.nowMs + verifyDelay;
    this.addTrace('destination-verification', record, result.security.map((outcome) => `${outcome.check}: ${outcome.result}`).join(' · '), {
      attemptId,
      nodeId: record.destinationNodeId,
    });
    if (result.accepted) {
      this.factory.lastAcceptedBytesByService.set(service.id, bytes);
      record.completedAtMs = completedAt;
      this.finish(
        record,
        'accepted',
        completedAt <= record.deadlineAtMs ? 'Accepted on time' : `Accepted late (+${(completedAt - record.deadlineAtMs).toFixed(1)} ms)`,
        completedAt,
        attemptId,
      );
      const decoded = result.plaintext ? decodeFileChunk(result.plaintext) : null;
      if (decoded) this.receiveFileChunk(record, decoded.header, decoded.chunk, completedAt, attemptId);
    } else {
      record.completedAtMs = completedAt;
      this.logEntry('security', `${record.id} rejected at ${record.destinationNodeId}: ${result.reason}`);
      this.finish(record, 'rejected', result.reason, completedAt, attemptId);
    }
  }

  private receiveFileChunk(record: MessageRecord, header: Parameters<FileReassembler['add']>[0], chunk: Buffer, atMs: number, attemptId: string | null): void {
    const completed = this.reassembler.add(header, chunk, record.id, atMs);
    if (!completed) return;
    // The destination checks against its own copy of the publisher's digest, not the one in the chunk header.
    const reference = this.datasets.catalogue;
    const bytes = this.reassembler.bytesOf(completed.transferId);
    completed.matchesPublished =
      reference !== null && completed.calculatedSha256 === reference.publishedSha256 && bytes !== undefined && bytes.equals(reference.bytes);
    const summary = `${completed.fileName}: ${completed.chunkCount} chunks reassembled (${completed.totalBytes} B), SHA-256 ${completed.calculatedSha256?.slice(0, 16)}… ${completed.matchesPublished ? '= published digest ✓' : '≠ published digest ✕'}`;
    this.addTrace('file-verified', record, summary, {
      attemptId,
      nodeId: record.destinationNodeId,
      details: { transferId: completed.transferId, matchesPublished: completed.matchesPublished, sha256: completed.calculatedSha256 },
    });
    this.logEntry('security', `${completed.transferId} ${summary}`);
  }

  private finish(
    record: MessageRecord,
    status: 'accepted' | 'rejected' | 'dropped' | 'blocked',
    reason: string,
    atMs = this.nowMs,
    attemptId: string | null = null,
  ): void {
    record.status = status;
    record.statusReason = reason;
    if (record.completedAtMs === null && status !== 'blocked') record.completedAtMs = atMs;
    const kind: TraceEventKind = status === 'accepted' ? 'accepted' : status === 'rejected' ? 'rejected' : 'dropped';
    this.addTrace(kind, record, reason, { attemptId, nodeId: status === 'accepted' || status === 'rejected' ? record.destinationNodeId : null }, atMs);
  }

  private retryQueued(): void {
    for (const [messageId, entry] of [...this.queued]) {
      const record = this.messages.get(messageId);
      if (!record) continue;
      const service = this.service(record);
      if (this.nowMs - entry.sinceMs > service.maxQueueMs) {
        this.queued.delete(messageId);
        record.queuedDurationMs += this.nowMs - entry.sinceMs;
        this.finish(record, 'dropped', `Queue limit ${service.maxQueueMs} ms exceeded at ${entry.nodeId}`);
        continue;
      }
      if (this.startAttempt(record, entry.nodeId, this.nowMs, false)) {
        this.queued.delete(messageId);
        record.queuedDurationMs += this.nowMs - entry.sinceMs;
      }
    }
  }
}

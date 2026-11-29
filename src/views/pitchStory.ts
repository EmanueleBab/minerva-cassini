// Pitch narrative derived from engine state: acts (grouped incidents and weather windows), what each act
// is doing right now (attack → detection → response → impact) and which external data source is driving
// which calculation at this instant. Every sentence is computed from the snapshot, the scenario and the
// /api/overview payload; nothing is scripted text about outcomes.

import type { EngineSnapshot, LinkState, MessageRecord, PrecipitationSeries, Scenario, ScheduledIncident } from '../../shared/domain.ts';
import type { MissionOverview } from '../../shared/overview.ts';
import type { DatasetDescriptor } from '../api.ts';
import { verifiedFileCount } from './pitchShared.ts';

export type ActKind = 'weather' | 'signature' | 'ground' | 'timing' | 'identity' | 'terminal' | 'flood';

export interface Act {
  id: string;
  kind: ActKind;
  title: string;
  startS: number;
  endS: number;
  incidents: ScheduledIncident[];
  siteId: string | null;
}

export interface ActStatus {
  attack: string;
  detection: string;
  response: string;
  impact: string;
  tone: 'ok' | 'warn' | 'bad';
}

const KIND_OF: Record<string, ActKind> = {
  protectedMessageFixture: 'signature',
  groundStationRansomware: 'ground',
  terrestrialLinkCut: 'ground',
  gatewayOutage: 'ground',
  gnssSpoofing: 'timing',
  gnssJamming: 'timing',
  timingReferenceLoss: 'timing',
  receiverDegradation: 'timing',
  credentialRevocation: 'identity',
  managementPlaneCompromise: 'terminal',
  trafficFlood: 'flood',
};

export const ACT_ICON: Record<ActKind, string> = { weather: '⛈', signature: '✒', ground: '☠', timing: '⏱', identity: '🔑', terminal: '⌁', flood: '≋' };

/** Rain rate at a site at simulation time (series samples mark the END of their accumulation interval). */
export function rainAt(series: PrecipitationSeries | undefined, unixMs: number): number {
  if (!series) return 0;
  const intervalMs = series.accumulationIntervalS * 1000;
  const sample = series.samples.find((candidate) => {
    const endMs = Date.parse(candidate.timeIso);
    return unixMs <= endMs && unixMs > endMs - intervalMs;
  });
  return sample?.meanRateMmPerHour ?? 0;
}

/** Storm windows: contiguous stretches of ≥ 10 mm/h in a precipitation series. */
function weatherActs(scenario: Scenario): Act[] {
  const epochMs = Date.parse(scenario.epochIso);
  const acts: Act[] = [];
  for (const series of scenario.environment.precipitation) {
    let start: number | null = null;
    for (let second = 0; second <= scenario.durationS; second += 5) {
      const wet = rainAt(series, epochMs + second * 1000) >= 10;
      if (wet && start === null) start = second;
      if ((!wet || second === scenario.durationS) && start !== null) {
        const node = scenario.groundNodes.find((candidate) => candidate.id === series.siteNodeId);
        acts.push({
          id: `weather-${series.siteNodeId}-${start}`,
          kind: 'weather',
          title: `Tropical storm over ${node?.name.split(' (')[0] ?? series.siteNodeId}`,
          startS: start,
          endS: second,
          incidents: [],
          siteId: series.siteNodeId,
        });
        start = null;
      }
    }
  }
  return acts;
}

function siteOf(incident: ScheduledIncident, scenario: Scenario): string | null {
  const kind = incident.kind;
  switch (kind.type) {
    case 'groundStationRansomware':
    case 'trafficFlood':
    case 'gatewayOutage':
      return kind.nodeId;
    case 'terrestrialLinkCut':
      return scenario.terrestrialLinks.find((link) => link.id === kind.linkId)?.nodeAId ?? null;
    case 'gnssSpoofing':
    case 'receiverDegradation':
    case 'timingReferenceLoss':
      return scenario.timingReceivers.find((receiver) => receiver.id === kind.receiverId)?.nodeId ?? null;
    case 'gnssJamming':
      return scenario.timingReceivers[0]?.nodeId ?? null;
    case 'managementPlaneCompromise':
      return kind.terminalNodeIds[0] ?? null;
    case 'protectedMessageFixture':
      return scenario.services.find((service) => service.id === kind.serviceId)?.destinationNodeId ?? null;
    case 'credentialRevocation':
      return scenario.identities.find((identity) => identity.id === kind.identityId)?.nodeId ?? null;
    default:
      return null;
  }
}

/** Acts of the story: weather windows plus incidents; fixtures within 40 s of each other form one attack wave. */
export function buildActs(scenario: Scenario): Act[] {
  const acts: Act[] = [...weatherActs(scenario)];
  const sorted = [...scenario.incidents].sort((a, b) => a.startS - b.startS);
  let wave: Act | null = null;
  for (const incident of sorted) {
    const kind = KIND_OF[incident.kind.type] ?? 'ground';
    if (kind === 'signature') {
      if (wave && incident.startS - wave.endS <= 40) {
        wave.incidents.push(incident);
        wave.endS = incident.startS + 15;
        continue;
      }
      wave = {
        id: `wave-${incident.id}`,
        kind,
        title: 'Forged-message attack wave',
        startS: incident.startS,
        endS: incident.startS + 15,
        incidents: [incident],
        siteId: siteOf(incident, scenario),
      };
      acts.push(wave);
      continue;
    }
    acts.push({
      id: incident.id,
      kind,
      title: incident.name,
      startS: incident.startS,
      endS: incident.endS ?? scenario.durationS,
      incidents: [incident],
      siteId: siteOf(incident, scenario),
    });
  }
  return acts.sort((a, b) => a.startS - b.startS);
}

const shortReason = (message: MessageRecord) =>
  message.statusReason
    .replace(/^Signature: /, '')
    .replace(/ against .*$/, '')
    .replace(/^Sender identity registered: /, '')
    .replace(/^Replay protection: /, 'replay: ')
    .replace(/^Credential status: /, '')
    .replace(/^Access policy: /, '');

const FIXTURE_LABEL: Record<string, string> = {
  tamperedCiphertext: 'tampered ciphertext',
  invalidSignature: 'forged signature',
  replay: 'replayed message',
  unknownIdentity: 'unregistered sender',
  revokedIdentity: 'revoked key',
  restrictedIdentity: 'restricted identity',
};

function stationLinks(snapshot: EngineSnapshot, siteId: string): LinkState[] {
  return snapshot.links.filter((link) => link.kind === 'ground-satellite' && link.nodeAId === siteId && link.active);
}

/** Gateways carrying recently delivered traffic (the ground node at the far end of the last satellite hop). */
function gatewaysInUse(snapshot: EngineSnapshot, scenario: Scenario): string[] {
  const gateways = new Set(scenario.groundNodes.filter((node) => node.kind === 'gateway').map((node) => node.id));
  const used = new Set<string>();
  for (const message of snapshot.messages.slice(-60)) {
    for (const hop of message.attempts.at(-1)?.hops ?? []) {
      if (gateways.has(hop.toId)) used.add(hop.toId);
      if (gateways.has(hop.fromId)) used.add(hop.fromId);
    }
  }
  return [...used].map((id) => scenario.groundNodes.find((node) => node.id === id)?.name.split(' (')[0] ?? id);
}

function servicePercent(overview: MissionOverview | null, serviceId: string): string {
  const service = overview?.services.find((candidate) => candidate.serviceId === serviceId);
  return service?.deliveryRatio === null || service?.deliveryRatio === undefined ? '—' : `${(service.deliveryRatio * 100).toFixed(1)} %`;
}

/** What the act is doing right now, from live engine state. */
export function actStatus(act: Act, snapshot: EngineSnapshot, scenario: Scenario, overview: MissionOverview | null): ActStatus {
  const nowMs = Date.parse(scenario.epochIso) + snapshot.simTimeMs;
  const siteName = scenario.groundNodes.find((node) => node.id === act.siteId)?.name.split(' (')[0] ?? act.siteId ?? '';
  const incident = act.incidents[0];
  const timing = snapshot.timing[0];
  switch (act.kind) {
    case 'weather': {
      const series = scenario.environment.precipitation.find((candidate) => candidate.siteNodeId === act.siteId);
      const rate = rainAt(series, nowMs);
      const links = act.siteId ? stationLinks(snapshot, act.siteId) : [];
      const link = links[0];
      const fade = link?.forward.rainAttenuationDb ?? null;
      const margin = link?.forward.marginDb ?? null;
      const services = scenario.services.filter((service) => service.sourceNodeId === act.siteId || service.destinationNodeId === act.siteId);
      return {
        attack: `${rate.toFixed(0)} mm/h of rain over ${siteName} (ERA5 baseline + storm cell)`,
        detection: fade === null ? `${siteName} has lost every satellite link` : `ITU-R P.838/P.618 rain fade −${fade.toFixed(1)} dB on the Ka uplink`,
        response:
          link && margin !== null
            ? `Adaptive coding steps down to ${link.forward.modcodId ?? 'no MODCOD'} · ${margin.toFixed(1)} dB margin left`
            : 'No usable link: packets queue, then expire',
        impact: services.map((service) => `${service.name.split(' — ')[0]} ${servicePercent(overview, service.id)} delivered`).join(' · ') || '—',
        tone: !link ? 'bad' : (margin ?? 0) < 3 ? 'warn' : 'ok',
      };
    }
    case 'signature': {
      const fixtures = snapshot.messages.filter(
        (message) =>
          message.fixture !== null &&
          act.incidents.some((candidate) => candidate.kind.type === 'protectedMessageFixture' && candidate.kind.serviceId === message.serviceId),
      );
      const done = fixtures.filter((message) => message.status === 'rejected' || message.status === 'accepted');
      const accepted = done.filter((message) => message.status === 'accepted').length;
      const labels = act.incidents.map((candidate) =>
        candidate.kind.type === 'protectedMessageFixture' ? (FIXTURE_LABEL[candidate.kind.fixture] ?? candidate.kind.fixture) : '',
      );
      return {
        attack: `${act.incidents.length} forged messages injected: ${[...new Set(labels)].join(', ')}`,
        detection: done.length > 0 ? done.slice(-3).map(shortReason).join(' · ') : 'Waiting for the forged messages to reach their destination…',
        response: 'Rejected at the destination before any data is used: signature, replay window, key registry, access policy',
        impact: accepted > 0 ? `${accepted} forged message(s) ACCEPTED` : `${done.length}/${act.incidents.length} rejected · 0 accepted`,
        tone: accepted > 0 ? 'bad' : 'ok',
      };
    }
    case 'ground': {
      const via = gatewaysInUse(snapshot, scenario);
      const failing = overview?.services.filter((service) => service.availability.at(-1)?.[1] === 0) ?? [];
      return {
        attack: incident?.name ?? act.title,
        detection:
          incident?.kind.type === 'terrestrialLinkCut'
            ? 'Fibre reported down — removed from the routing graph'
            : `${siteName} not operational — removed from the routing graph`,
        response: via.length > 0 ? `Traffic re-routed through ${via.join(', ')}` : 'Re-routing…',
        impact:
          failing.length > 0 ? `${failing.map((service) => service.serviceName.split(' — ')[0]).join(', ')} unreachable` : 'Every service still reachable',
        tone: failing.length > 0 ? 'bad' : 'ok',
      };
    }
    case 'timing': {
      const meaconing = incident?.kind.type === 'gnssSpoofing' && incident.kind.method === 'meaconing';
      const threshold = overview?.timing[0]?.thresholdNs ?? 1000;
      const detected = timing?.galileo.classification.kind.startsWith('Authentication failure') ?? false;
      const estimate = timing?.estimatedUncertaintyNs ?? null;
      const truth = timing?.trueTimeErrorNs ?? null;
      return {
        attack: incident?.name ?? act.title,
        detection: timing?.spoofingUndetected
          ? meaconing
            ? 'Not detected: the signals are authentic, so OSNMA tags verify'
            : 'Not detected by the receiver'
          : detected
            ? 'OSNMA navigation-message authentication failed: forged data rejected'
            : timing?.mode === 'holdover'
              ? 'Galileo signals lost'
              : 'Monitoring…',
        response:
          timing?.mode === 'holdover'
            ? 'Receiver switches to holdover on its local oscillator'
            : timing?.mode === 'locked'
              ? 'Receiver stays locked'
              : 'No time source available',
        impact:
          truth !== null && estimate !== null && truth > estimate + 1
            ? `True time error ${truth.toFixed(0)} ns vs ${threshold} ns allowed — hidden from the operator`
            : `Timing uncertainty ${estimate?.toFixed(0) ?? '—'} ns of ${threshold} ns allowed`,
        tone: timing?.spoofingUndetected ? 'bad' : timing?.mode === 'holdover' ? 'warn' : 'ok',
      };
    }
    case 'identity': {
      const identityId = incident?.kind.type === 'credentialRevocation' ? incident.kind.identityId : '';
      const blocked = snapshot.messages.filter((message) => message.status === 'blocked' && message.statusReason.includes('identity')).length;
      const services = scenario.services.filter((service) => service.senderIdentityId === identityId);
      return {
        attack: incident?.name ?? act.title,
        detection: `Operator revokes ${identityId} in the key registry`,
        response: 'Every endpoint refuses traffic signed with that key — even valid signatures',
        impact: `${services.map((service) => `${service.name.split(' — ')[0]} ${servicePercent(overview, service.id)}`).join(' · ')} · ${blocked} recent messages blocked`,
        tone: 'warn',
      };
    }
    case 'terminal': {
      const services = scenario.services.filter((service) => service.sourceNodeId === act.siteId || service.destinationNodeId === act.siteId);
      return {
        attack: incident?.name ?? act.title,
        detection: `${siteName} terminal stops answering — wiped`,
        response: 'Commands are queued for 5 s, then expire: no backup path to a wiped terminal',
        impact: services.map((service) => `${service.name.split(' — ')[0]} ${servicePercent(overview, service.id)} delivered`).join(' · '),
        tone: 'bad',
      };
    }
    case 'flood': {
      const links = act.siteId ? snapshot.links.filter((link) => link.kind === 'ground-satellite' && link.nodeAId === act.siteId) : [];
      const exhausted = links.filter((link) => link.reasons.some((reason) => /capacity exhausted/.test(reason))).length;
      const via = gatewaysInUse(snapshot, scenario);
      return {
        attack: incident?.name ?? act.title,
        detection: `${exhausted} satellite links at ${siteName} saturated (capacity exhausted)`,
        response: via.length > 0 ? `Routing avoids ${siteName}: traffic through ${via.join(', ')}` : 'Routing around the flood…',
        impact: 'Services keep their delivery targets while capacity remains elsewhere',
        tone: 'warn',
      };
    }
  }
}

export interface LiveSource {
  id: string;
  name: string;
  provider: string;
  usedFor: string;
  now: string;
  active: boolean;
  status: string;
}

/** External data and runtime APIs, and what each one is driving at this instant. */
export function liveSources(snapshot: EngineSnapshot, scenario: Scenario, overview: MissionOverview | null, descriptors: DatasetDescriptor[]): LiveSource[] {
  const nowMs = Date.parse(scenario.epochIso) + snapshot.simTimeMs;
  const status = (prefix: string) => {
    const matches = descriptors.filter(
      (descriptor) =>
        descriptor.id.startsWith(prefix) && scenario.groundNodes.some((node) => descriptor.id.endsWith(node.id) || !descriptor.id.match(/-[A-Z-]+$/)),
    );
    const imported = matches.filter((descriptor) => descriptor.status === 'Imported');
    return matches.length === 0 ? '—' : `${imported.length}/${matches.length} imported`;
  };
  const comm = scenario.satellites.filter((satellite) => satellite.role === 'communication' && satellite.provenance === 'Official').length;
  const groundLinks = snapshot.links.filter((link) => link.kind === 'ground-satellite' && link.active).length;
  const isl = snapshot.links.filter((link) => link.kind === 'inter-satellite' && link.eligible).length;
  const timing = snapshot.timing[0];
  const rain = scenario.environment.precipitation
    .map((series) => ({ site: series.siteNodeId, rate: rainAt(series, nowMs), synthetic: series.provenance === 'Synthetic' }))
    .sort((a, b) => b.rate - a.rate);
  const wettest = rain[0];
  const wettestFade = wettest ? Math.max(0, ...stationLinks(snapshot, wettest.site).map((link) => link.forward.rainAttenuationDb ?? 0)) : 0;
  const scintillation = Math.max(
    0,
    ...snapshot.links.filter((link) => link.kind === 'ground-satellite' && link.active).map((link) => link.forward.scintillationFadeDb ?? 0),
  );
  const verified = verifiedFileCount(snapshot);
  const catalogueInFlight = snapshot.messages.some(
    (message) => message.serviceId === 'SVC-CAT' && (message.status === 'in-flight' || message.status === 'queued'),
  );
  const protectedCount = overview?.messages.created ?? snapshot.messages.length;
  return [
    {
      id: 'celestrak',
      name: 'CelesTrak GP (OMM JSON)',
      provider: 'CelesTrak',
      usedFor: 'Real orbits → SGP4 positions → which satellite each station can reach',
      now: `${comm} satellites propagated · ${groundLinks} station links · ${isl} inter-satellite links`,
      active: true,
      status: status('celestrak'),
    },
    {
      id: 'almanac',
      name: 'Galileo almanac (XML)',
      provider: 'EUSPA · European GNSS Service Centre',
      usedFor: 'Galileo geometry → satellites visible from the Fucino timing receiver',
      now: timing ? `${timing.galileo.expectedSatelliteIds.length} Galileo satellites in view` : '—',
      active: true,
      status: status('galileo-almanac'),
    },
    {
      id: 'status',
      name: 'Galileo constellation status',
      provider: 'EUSPA · European GNSS Service Centre',
      usedFor: 'Official health → which satellites the receiver may use',
      now: timing
        ? `${timing.galileo.eligibleSatelliteIds.length}/${timing.galileo.expectedSatelliteIds.length} healthy · ${timing.galileo.classification.kind}`
        : '—',
      active: true,
      status: status('galileo-status'),
    },
    {
      id: 'nagu',
      name: 'Galileo NAGU notices',
      provider: 'EUSPA · European GNSS Service Centre',
      usedFor: 'Announced outages → documented vs unexpected disruptions',
      now:
        timing?.galileo.classification.kind === 'Documented satellite service disruption'
          ? 'A notice explains a missing satellite'
          : 'No notice affects the run window',
      active: false,
      status: status('galileo-nagu'),
    },
    {
      id: 'era5-rain',
      name: 'ERA5 hourly precipitation',
      provider: 'Copernicus Climate Change Service (CDS API)',
      usedFor: 'Rain rate at each station → ITU-R P.838/P.618 rain fade on the Ka links',
      now:
        wettest && wettest.rate > 0.05
          ? `Wettest: ${wettest.site} ${wettest.rate.toFixed(1)} mm/h${wettest.synthetic ? ' (storm cell)' : ''} → −${wettestFade.toFixed(1)} dB`
          : 'Dry at every station',
      active: (wettest?.rate ?? 0) > 0.5,
      status: status('copernicus-era5-'),
    },
    {
      id: 'era5-surface',
      name: 'ERA5 2 m temperature & dewpoint',
      provider: 'Copernicus Climate Change Service (CDS API)',
      usedFor: 'Humidity → ITU-R P.453 wet refractivity → P.618 scintillation fade',
      now: `Up to −${scintillation.toFixed(2)} dB scintillation on active links`,
      active: scintillation > 0,
      status: status('copernicus-era5-surface'),
    },
    {
      id: 'catalogue',
      name: 'CDSE CSV Catalogue API',
      provider: 'Copernicus Data Space Ecosystem',
      usedFor: 'Real Sentinel-6A catalogue + published SHA-256 → carried GSOC → New Norcia and verified',
      now: `${verified} copies verified byte-for-byte${catalogueInFlight ? ' · a chunk is in flight' : ''}`,
      active: catalogueInFlight,
      status: status('copernicus-catalogue'),
    },
    {
      id: 'crypto',
      name: 'OpenSSL via Node.js crypto',
      provider: 'AES-256-GCM · Ed25519 · X25519 · HKDF · ML-KEM-768 · ML-DSA-65',
      usedFor: 'Every packet is really encrypted, signed and verified',
      now: `${protectedCount.toLocaleString('en')} messages protected · ${overview?.fixtures.rejected ?? 0} forgeries rejected`,
      active: true,
      status: 'runtime',
    },
  ];
}

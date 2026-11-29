// Live mission overview payload (GET /api/overview), shared by server and interface.

export type RequirementStatus = 'Passed' | 'Failed' | 'Unknown' | 'Inconclusive';

export interface OverviewService {
  serviceId: string;
  serviceName: string;
  verdict: RequirementStatus;
  failedRequirements: string[];
  unknownRequirements: string[];
  offered: number;
  accepted: number;
  deliveryRatio: number | null;
  communicationAvailability: number | null;
  p95DelayMs: number | null;
  /** [timeS, state] with state 1 = route + eligible, 0 = unavailable, -1 = eligibility unknown. */
  availability: Array<[number, 1 | 0 | -1]>;
}

export interface OverviewTiming {
  receiverId: string;
  thresholdNs: number | null;
  /** [timeS, uncertaintyNs | null, mode] */
  /** [timeS, estimated uncertainty ns | null, mode, true error ns | null (simulation ground truth)] */
  samples: Array<[number, number | null, 'locked' | 'holdover' | 'unavailable', number | null]>;
}

/** Service traffic created in one time bucket and what became of it (handshakes excluded). */
export interface OverviewTrafficBucket {
  startS: number;
  endS: number;
  delivered: number;
  /** Dropped (no route/capacity/deadline) or blocked (policy). */
  lost: number;
  /** Rejected by a security check (tampered, replayed, forged, revoked). */
  rejected: number;
  inFlight: number;
  /** Delivery delay of messages delivered in this bucket; null when none. */
  p50DelayMs: number | null;
  p95DelayMs: number | null;
}

export interface OverviewIncident {
  id: string;
  name: string;
  type: string;
  startS: number;
  /** null = still running at the end of the run; equals startS for instantaneous fixtures. */
  endS: number | null;
  active: boolean;
}

export interface MissionOverview {
  simTimeS: number;
  durationS: number;
  services: OverviewService[];
  timing: OverviewTiming[];
  messages: { created: number; accepted: number; rejected: number; dropped: number; blocked: number; inFlight: number };
  fixtures: { injected: number; rejected: number; accepted: number };
  handovers: number;
  traffic: OverviewTrafficBucket[];
  /** Incidents that have started by the current simulation time. */
  incidents: OverviewIncident[];
  consumers: Array<{
    consumerId: string;
    name: string;
    sector: string;
    dependsOnServiceIds: string[];
    downtimeS: number;
    observedS: number;
    currentlyDown: boolean;
    outages: number;
    longestOutageS: number;
    exposureEur: number | null;
  }>;
}

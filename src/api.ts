// Thin client for the MINERVA backend. The interface never computes simulation
// state itself; it renders snapshots and sends commands.

import type { MissionOverview } from '../shared/overview.ts';
import { useEffect, useState } from 'react';
import type { EngineSnapshot, FixtureKind, IncidentKind, MessageRecord, Scenario, TraceEvent } from '../shared/domain.ts';

export interface StreamState {
  snapshot: EngineSnapshot | null;
  generation: number;
  assessmentStatus: string;
  connected: boolean;
  /** Built-in scenario the server session is running (`turin` or `world`). */
  presetId: string;
}

export function useEngineStream(): StreamState {
  const [state, setState] = useState<StreamState>({ snapshot: null, generation: 0, assessmentStatus: 'idle', connected: false, presetId: 'turin' });
  useEffect(() => {
    const source = new EventSource('/api/events');
    source.onmessage = (event: MessageEvent<string>) => {
      const parsed = JSON.parse(event.data) as { snapshot: EngineSnapshot; generation: number; assessmentStatus: string; presetId?: string };
      setState({ ...parsed, presetId: parsed.presetId ?? 'turin', connected: true });
    };
    // On disconnect we keep the last snapshot visible but flag it; we never extrapolate state.
    source.onerror = () => setState((previous) => ({ ...previous, connected: false }));
    return () => source.close();
  }, []);
  return state;
}

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, headers: { 'content-type': 'application/json' } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const response = await fetch(path, init);
  const payload: unknown = await response.json();
  if (!response.ok) {
    const message = typeof payload === 'object' && payload !== null && 'error' in payload ? String((payload as { error: unknown }).error) : response.statusText;
    throw new Error(message);
  }
  return payload as T;
}

export const api = {
  control: (action: string, extra: Record<string, unknown> = {}) => request('POST', '/api/control', { action, ...extra }),
  send: (serviceId: string, fixture: FixtureKind | null) => request('POST', '/api/send', { serviceId, fixture }),
  incident: (name: string, kind: IncidentKind, durationS: number | null) => request('POST', '/api/incident', { name, kind, durationS }),
  endIncident: (incidentId: string) => request('POST', '/api/incident/end', { incidentId }),
  satellite: (body: Record<string, unknown>) => request('POST', '/api/satellite', body),
  node: (nodeId: string, enabled: boolean) => request('POST', '/api/node', { nodeId, enabled }),
  radio: (nodeId: string, interfaceId: string, enabled: boolean) => request('POST', '/api/interface', { nodeId, interfaceId, enabled }),
  environment: (enabled: boolean) => request('POST', '/api/environment', { enabled }),
  profile: (profile: string) => request('POST', '/api/profile', { profile }),
  constellation: (source: 'synthetic' | 'celestrak-gp') => request('POST', '/api/constellation', { source }),
  editScenario: (edits: Array<Record<string, unknown>>) => request('POST', '/api/scenario/edit', edits),
  loadProject: (project: unknown) => request('POST', '/api/project', project),
  runAssessment: () => request('POST', '/api/assessment/run'),
  assessment: () => request<AssessmentResponse>('GET', '/api/assessment'),
  scenario: () => request<ScenarioResponse>('GET', '/api/scenario'),
  datasets: () => request<DatasetsResponse>('GET', '/api/datasets'),
  overview: () => request<MissionOverview>('GET', '/api/overview'),
  presets: () => request<PresetsResponse>('GET', '/api/presets'),
  preset: (id: 'turin' | 'world') => request('POST', '/api/preset', { id }),
  message: (id: string) => request<{ message: MessageRecord; trace: TraceEvent[] }>('GET', `/api/messages/${encodeURIComponent(id)}`),
  orbit: (id: string) => request<{ satelliteId: string; trackEcefM: Array<[number, number, number]> }>('GET', `/api/orbit/${encodeURIComponent(id)}`),
};

export interface ScenarioResponse {
  scenario: Scenario;
  dependencyErrors: string[];
  sharedDependencies: Array<{ compositeId: string; alternatives: string[]; sharedLeafIds: string[] }>;
}

export interface DatasetDescriptor {
  id: string;
  sourceName: string;
  url: string;
  datasetIdentifier: string;
  expectedPath: string;
  status: string;
  statusDetail: string;
  retrievalDate: string | null;
  observationEpoch: string | null;
  importedRecords: number;
  fieldsConsumed: string[];
  units: string;
  consumingModel: string;
  simulationStateAffected: string;
  decisionAffected: string;
  outcomeAffected: string;
  automatedTest: string;
  limitations: string[];
}

export interface DatasetsResponse {
  descriptors: DatasetDescriptor[];
  crypto: { runtime: string; openssl: string; classical: boolean; postQuantum: boolean; postQuantumReason: string };
  catalogue: { fileName: string; publishedSha256: string; calculatedSha256: string; matches: boolean } | null;
}

export interface RequirementResultView {
  label: string;
  status: string;
  explanation: string;
  observed: string;
}

export interface ServiceAssessmentView {
  serviceId: string;
  serviceName: string;
  verdict: string;
  metrics: Record<string, number | boolean | null | string>;
  requirements: RequirementResultView[];
}

export interface VariantResultView {
  variant: { id: string; name: string; description: string; resourceDifferences: string[] };
  status: string;
  unavailableReason: string | null;
  verdict: string | null;
  services: ServiceAssessmentView[];
  timing: Array<{ receiverId: string; maxUncertaintyNs: number | null; maxTrueErrorNs?: number | null; holdoverSeconds: number; unknownSamples: number }>;
  handoverCount: number;
  wallClockMs: number;
  consumers?: Array<{
    consumerId: string;
    name: string;
    sector: string;
    downtimeS: number;
    observedS: number;
    outages: number;
    longestOutageS: number;
    exposureEur: number | null;
  }>;
}

export interface AssessmentResponse {
  status: string;
  startedAtIso: string | null;
  error: string | null;
  result: {
    report: {
      variants: VariantResultView[];
      observations: string[];
      sharedDependencyFindings: ScenarioResponse['sharedDependencies'];
      generatedAtIso: string;
      runtime: string;
    };
    contributions: Array<{ sourceId: string; description: string; status: string; changes: string[] }>;
  } | null;
}

export interface WorldSiteView {
  id: string;
  name: string;
  realOperator: string;
  country: string;
  latitudeDeg: number;
  longitudeDeg: number;
  source: string;
  kind: string;
}

export interface PresetsResponse {
  current: string;
  presets: Array<{ id: 'turin' | 'world'; name: string; available: boolean; reason: string | null }>;
  worldSites: WorldSiteView[];
}

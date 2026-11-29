// Left-hand panel tabs: components (ground segment, backhaul, services, environment), satellite
// catalogue (search, add, enable/disable, restore), dependency conditions, data sources with
// provenance, and the threat/incident library.

import { useState } from 'react';
import type { EngineSnapshot, FixtureKind, IncidentKind, Scenario, ScenarioSatellite } from '../../shared/domain.ts';
import { api, type DatasetsResponse, type ScenarioResponse } from '../api.ts';
import type { Selection } from '../views/shared.ts';
import { errorMessage } from '../format.ts';

type ErrorHandler = (message: string) => void;

function useAction(onError: ErrorHandler) {
  return (operation: Promise<unknown>) => operation.catch((error: unknown) => onError(errorMessage(error)));
}

export function ComponentsPanel({
  scenario,
  snapshot,
  selection,
  onSelect,
  onError,
}: {
  scenario: Scenario;
  snapshot: EngineSnapshot;
  selection: Selection;
  onSelect: (selection: Selection) => void;
  onError: ErrorHandler;
}) {
  const act = useAction(onError);
  return (
    <div>
      <h3 className="section">Ground segment</h3>
      {scenario.groundNodes.map((node) => (
        <div
          key={node.id}
          className={`list-item ${selection?.kind === 'node' && selection.id === node.id ? 'selected' : ''}`}
          onClick={() => onSelect({ kind: 'node', id: node.id })}
        >
          <span className={`dot`} style={{ background: node.enabled ? 'var(--ok)' : 'var(--bad)' }} />
          <span className="grow mono">{node.id}</span>
          <span className="faint">{node.kind}</span>
          <button
            className="btn small"
            onClick={(event) => {
              event.stopPropagation();
              void act(api.node(node.id, !node.enabled));
            }}
          >
            {node.enabled ? 'Disable' : 'Enable'}
          </button>
        </div>
      ))}
      <h3 className="section">Terrestrial backhaul</h3>
      {scenario.terrestrialLinks.map((link) => {
        const state = snapshot.links.find((candidate) => candidate.id === link.id);
        return (
          <div key={link.id} className="list-item" onClick={() => onSelect({ kind: 'link', id: link.id })}>
            <span className="dot" style={{ background: state?.eligible ? 'var(--ok)' : 'var(--bad)' }} />
            <span className="grow">{link.name}</span>
          </div>
        );
      })}
      <h3 className="section">Services</h3>
      {scenario.services.map((service) => (
        <div key={service.id} className="list-item" title={`${service.sourceNodeId} → ${service.destinationNodeId}`}>
          <span className="grow">{service.name}</span>
          <span className="faint mono">
            {service.payloadBytes} B / {service.intervalMs} ms
          </span>
          <button className="btn small" onClick={() => void act(api.send(service.id, null))}>
            Send
          </button>
        </div>
      ))}
      <h3 className="section">Environment</h3>
      <label className="list-item">
        <input type="checkbox" checked={scenario.environment.enabled} onChange={(event) => void act(api.environment(event.target.checked))} />
        <span className="grow">
          Apply rain attenuation (rain height {scenario.environment.rainHeightKm} km, factor {scenario.environment.representativeRateFactor})
        </span>
      </label>
      {scenario.environment.precipitation.map((series) => (
        <div key={series.siteNodeId} className="list-item">
          <span className="grow mono">{series.siteNodeId}</span>
          <span className={`badge ${series.provenance}`}>{series.provenance}</span>
          <span className="faint">{series.sourceId}</span>
        </div>
      ))}
    </div>
  );
}

const TEMPLATES: Record<'LEO' | 'MEO' | 'GEO', { altitudeKm: number; inclinationDeg: number }> = {
  LEO: { altitudeKm: 1200, inclinationDeg: 55 },
  MEO: { altitudeKm: 8062, inclinationDeg: 0 },
  GEO: { altitudeKm: 35786, inclinationDeg: 0 },
};

export function SatelliteCatalogue({
  scenario,
  selection,
  onSelect,
  onError,
}: {
  scenario: Scenario;
  selection: Selection;
  onSelect: (selection: Selection) => void;
  onError: ErrorHandler;
}) {
  const act = useAction(onError);
  const [query, setQuery] = useState('');
  const [template, setTemplate] = useState<'LEO' | 'MEO' | 'GEO'>('LEO');
  const [altitudeKm, setAltitudeKm] = useState(TEMPLATES.LEO.altitudeKm);
  const [inclinationDeg, setInclinationDeg] = useState(TEMPLATES.LEO.inclinationDeg);
  const [raanDeg, setRaanDeg] = useState(0);
  const [meanAnomalyDeg, setMeanAnomalyDeg] = useState(0);
  const [counter, setCounter] = useState(1);
  const filtered = scenario.satellites.filter((satellite) =>
    `${satellite.id} ${satellite.name} ${satellite.orbitClass} ${satellite.role}`.toLowerCase().includes(query.toLowerCase()),
  );

  const addSatellite = () => {
    const id = `USR-${template}-${counter}`;
    setCounter(counter + 1);
    const satellite: ScenarioSatellite = {
      id,
      name: `User-defined ${template} ${counter}`,
      role: 'communication',
      orbitClass: template,
      provenance: 'Synthetic',
      sourceId: 'user-defined',
      enabled: true,
      orbit: {
        kind: 'keplerian',
        epochIso: scenario.epochIso,
        semiMajorAxisM: 6_378_137 + altitudeKm * 1000,
        eccentricity: 0,
        inclinationDeg,
        raanDeg,
        argumentOfPerigeeDeg: 0,
        meanAnomalyDeg,
        applyJ2: true,
      },
      bands: [{ band: 'Ka', eirpDbw: template === 'LEO' ? 38 : 50, gOverTDbPerK: template === 'LEO' ? 4 : 16, downlinkSymbolRateBaud: 20e6 }],
      isl: null,
    };
    void act(api.satellite({ action: 'add', satellite }));
    onSelect({ kind: 'satellite', id });
  };

  return (
    <div>
      <input
        type="search"
        placeholder={`Search ${scenario.satellites.length} satellites…`}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        aria-label="Search satellites"
      />
      <div style={{ maxHeight: 300, overflow: 'auto', marginTop: 6 }}>
        {filtered.map((satellite) => (
          <div
            key={satellite.id}
            className={`list-item ${selection?.kind === 'satellite' && selection.id === satellite.id ? 'selected' : ''}`}
            onClick={() => onSelect({ kind: 'satellite', id: satellite.id })}
          >
            <span className="dot" style={{ background: satellite.enabled ? 'var(--ok)' : 'var(--bad)' }} />
            <span className="grow mono">{satellite.id}</span>
            <span className="faint">{satellite.orbitClass}</span>
            <span className={`badge ${satellite.provenance}`}>{satellite.provenance}</span>
          </div>
        ))}
      </div>
      <h3 className="section">Add communication satellite</h3>
      <div className="form-row">
        <label>Template</label>
        <select
          value={template}
          onChange={(event) => {
            const value = event.target.value as 'LEO' | 'MEO' | 'GEO';
            setTemplate(value);
            setAltitudeKm(TEMPLATES[value].altitudeKm);
            setInclinationDeg(TEMPLATES[value].inclinationDeg);
          }}
        >
          <option>LEO</option>
          <option>MEO</option>
          <option>GEO</option>
        </select>
      </div>
      <div className="form-row">
        <label>Altitude (km)</label>
        <input type="number" value={altitudeKm} onChange={(event) => setAltitudeKm(Number(event.target.value))} />
      </div>
      <div className="form-row">
        <label>Inclination (°)</label>
        <input type="number" value={inclinationDeg} onChange={(event) => setInclinationDeg(Number(event.target.value))} />
      </div>
      <div className="form-row">
        <label>RAAN (°)</label>
        <input type="number" value={raanDeg} onChange={(event) => setRaanDeg(Number(event.target.value))} />
      </div>
      <div className="form-row">
        <label>Mean anomaly (°)</label>
        <input type="number" value={meanAnomalyDeg} onChange={(event) => setMeanAnomalyDeg(Number(event.target.value))} />
      </div>
      <div className="form-row">
        <button className="btn primary" onClick={addSatellite}>
          Add satellite
        </button>
        <button className="btn" onClick={() => void act(api.satellite({ action: 'restore-defaults' }))}>
          Restore default constellations
        </button>
      </div>
      <p className="faint">TLE/OMM import is disabled: no SGP4 implementation could be installed in this build.</p>
    </div>
  );
}

export function DependenciesPanel({ snapshot, scenarioInfo }: { snapshot: EngineSnapshot; scenarioInfo: ScenarioResponse | null }) {
  if (!scenarioInfo) return <p className="muted">Loading…</p>;
  const results = new Map(snapshot.conditions.map((result) => [result.id, result]));
  return (
    <div>
      {scenarioInfo.dependencyErrors.map((error) => (
        <div key={error} className="callout">
          {error}
        </div>
      ))}
      {scenarioInfo.sharedDependencies.map((finding) => (
        <div key={finding.compositeId} className="callout">
          Common-cause risk: {finding.alternatives.join(' / ')} share {finding.sharedLeafIds.join(', ')}
        </div>
      ))}
      <table className="grid">
        <thead>
          <tr>
            <th>Condition</th>
            <th>State</th>
            <th>Explanation</th>
          </tr>
        </thead>
        <tbody>
          {scenarioInfo.scenario.conditions.map((condition) => {
            const result = results.get(condition.id);
            const state = result?.satisfied === true ? 'passed' : result?.satisfied === false ? 'failed' : 'unknown';
            return (
              <tr key={condition.id} title={JSON.stringify(condition.kind)}>
                <td>
                  <div className="mono">{condition.id}</div>
                  <div className="faint">{condition.name}</div>
                </td>
                <td>
                  <span className={`badge ${state}`}>{state}</span>
                </td>
                <td>{result?.explanation ?? '—'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function DataSourcesPanel({ datasets }: { datasets: DatasetsResponse | null }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  if (!datasets) return <p className="muted">Loading…</p>;
  return (
    <div>
      <h3 className="section">Cryptographic runtime</h3>
      <dl className="kv">
        <dt>Runtime</dt>
        <dd>
          {datasets.crypto.runtime} / OpenSSL {datasets.crypto.openssl}
        </dd>
        <dt>Classical</dt>
        <dd>{datasets.crypto.classical ? 'AES-256-GCM, Ed25519, X25519, HKDF-SHA-256' : 'unavailable'}</dd>
        <dt>Post-quantum</dt>
        <dd>{datasets.crypto.postQuantum ? 'ML-KEM-768, ML-DSA-65 (native)' : datasets.crypto.postQuantumReason}</dd>
      </dl>
      <h3 className="section">European space datasets</h3>
      {datasets.descriptors.map((descriptor) => (
        <div key={descriptor.id} style={{ borderBottom: '1px solid var(--border)', padding: '4px 0' }}>
          <div className="list-item" onClick={() => setExpanded(expanded === descriptor.id ? null : descriptor.id)}>
            <span className={`badge ${descriptor.status}`}>{descriptor.status}</span>
            <span className="grow">{descriptor.sourceName}</span>
          </div>
          {expanded === descriptor.id && (
            <dl className="kv" style={{ padding: '4px 8px' }}>
              <dt>URL</dt>
              <dd>{descriptor.url}</dd>
              <dt>Dataset</dt>
              <dd>{descriptor.datasetIdentifier}</dd>
              <dt>Expected file</dt>
              <dd>{descriptor.expectedPath}</dd>
              <dt>Status</dt>
              <dd>{descriptor.statusDetail}</dd>
              <dt>Retrieved</dt>
              <dd>{descriptor.retrievalDate ?? '—'}</dd>
              <dt>Observation epoch</dt>
              <dd>{descriptor.observationEpoch ?? '—'}</dd>
              <dt>Records</dt>
              <dd>{descriptor.importedRecords}</dd>
              <dt>Fields</dt>
              <dd>{descriptor.fieldsConsumed.join(', ') || '—'}</dd>
              <dt>Units</dt>
              <dd>{descriptor.units || '—'}</dd>
              <dt>Model</dt>
              <dd>{descriptor.consumingModel}</dd>
              <dt>State affected</dt>
              <dd>{descriptor.simulationStateAffected}</dd>
              <dt>Decision affected</dt>
              <dd>{descriptor.decisionAffected}</dd>
              <dt>Outcome affected</dt>
              <dd>{descriptor.outcomeAffected}</dd>
              <dt>Test</dt>
              <dd>{descriptor.automatedTest}</dd>
              <dt>Limitations</dt>
              <dd>{descriptor.limitations.join(' · ')}</dd>
            </dl>
          )}
        </div>
      ))}
      {datasets.catalogue && (
        <div className={`callout ${datasets.catalogue.matches ? 'info' : ''}`}>
          Catalogue {datasets.catalogue.fileName}: published {datasets.catalogue.publishedSha256.slice(0, 16)}… calculated{' '}
          {datasets.catalogue.calculatedSha256.slice(0, 16)}… — {datasets.catalogue.matches ? 'MATCH' : 'MISMATCH'}
        </div>
      )}
    </div>
  );
}

const FIXTURES: Array<{ fixture: FixtureKind; label: string }> = [
  { fixture: 'tamperedCiphertext', label: 'Modified ciphertext' },
  { fixture: 'invalidSignature', label: 'Invalid signature' },
  { fixture: 'replay', label: 'Replay of accepted message' },
  { fixture: 'unknownIdentity', label: 'Unregistered endpoint' },
  { fixture: 'revokedIdentity', label: 'Revoked credentials' },
  { fixture: 'restrictedIdentity', label: 'Restricted identity' },
];

export function IncidentsPanel({ scenario, snapshot, onError }: { scenario: Scenario; snapshot: EngineSnapshot; onError: ErrorHandler }) {
  const act = useAction(onError);
  const [chosenServiceId, setServiceId] = useState(scenario.services[0]?.id ?? '');
  const serviceId = scenario.services.some((service) => service.id === chosenServiceId) ? chosenServiceId : (scenario.services[0]?.id ?? '');
  const [durationS, setDurationS] = useState(60);
  const active = new Set(snapshot.activeIncidentIds);
  const gateways = scenario.groundNodes.filter((node) => node.kind === 'gateway');
  const receiver = scenario.timingReceivers[0];
  const trigger = (name: string, kind: IncidentKind) => void act(api.incident(name, kind, durationS > 0 ? durationS : null));

  return (
    <div>
      <div className="callout info">
        All incidents are synthetic and confined to this simulation. No radio emission, interception or external system interaction occurs.
      </div>
      <h3 className="section">Schedule</h3>
      <table className="grid">
        <thead>
          <tr>
            <th>Start</th>
            <th>End</th>
            <th>Incident</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {scenario.incidents.map((incident) => (
            <tr key={incident.id}>
              <td className="mono">{incident.startS}</td>
              <td className="mono">{incident.endS ?? '—'}</td>
              <td>{incident.name}</td>
              <td>
                {active.has(incident.id) ? (
                  <button className="btn small" onClick={() => void act(api.endIncident(incident.id))}>
                    End
                  </button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3 className="section">Trigger now</h3>
      <div className="form-row">
        <label>Duration (s)</label>
        <input type="number" value={durationS} min={0} onChange={(event) => setDurationS(Number(event.target.value))} />
        <span className="faint">0 = until ended</span>
      </div>
      <h3 className="section">Threat library — real-world patterns</h3>
      <div className="threat-list">
        {gateways.map((gateway) => (
          <button
            key={`ddos-${gateway.id}`}
            className="btn threat"
            title="Most 2025 cyber operations against the space sector were DDoS (ETH Zurich CSS)"
            onClick={() => trigger(`DDoS flood on ${gateway.id} (500 Mbit/s)`, { type: 'trafficFlood', nodeId: gateway.id, offeredLoadBitsPerSecond: 500e6 })}
          >
            DDoS flood · {gateway.id}
          </button>
        ))}
        {gateways.map((gateway) => (
          <button
            key={`rw-${gateway.id}`}
            className="btn threat"
            title="Ransomware hits ground-segment IT; the station is down until recovery"
            onClick={() => trigger(`Ransomware at ${gateway.id}`, { type: 'groundStationRansomware', nodeId: gateway.id })}
          >
            Ransomware · {gateway.id}
          </button>
        ))}
        {gateways.map((gateway) => (
          <button
            key={`rwp-${gateway.id}`}
            className="btn threat"
            title="Partial ransomware: some modem/baseband controllers encrypted — the station runs at half capacity"
            onClick={() =>
              trigger(`Partial ransomware at ${gateway.id} (50 % capacity left)`, {
                type: 'groundStationRansomware',
                nodeId: gateway.id,
                remainingCapacityFraction: 0.5,
              })
            }
          >
            Ransomware (partial, 50 %) · {gateway.id}
          </button>
        ))}
        <button
          className="btn threat"
          title="KA-SAT 2022: a management-plane breach wiped user terminals across Europe"
          onClick={() =>
            trigger('Management-plane compromise: user terminals wiped (KA-SAT pattern)', {
              type: 'managementPlaneCompromise',
              terminalNodeIds: scenario.groundNodes.filter((node) => node.kind === 'userTerminal').map((node) => node.id),
            })
          }
        >
          Management-plane compromise · all terminals
        </button>
        {receiver &&
          (() => {
            const site = scenario.groundNodes.find((node) => node.id === receiver.nodeId);
            return site ? (
              <button
                className="btn threat"
                title="Area GNSS jamming like the persistent Baltic interference (≈123 000 flights affected, Jan–Apr 2025)"
                onClick={() =>
                  trigger(`GNSS jamming, 150 km around ${site.id}`, {
                    type: 'gnssJamming',
                    latitudeDeg: site.position.latitudeDeg,
                    longitudeDeg: site.position.longitudeDeg,
                    radiusKm: 150,
                  })
                }
              >
                GNSS jamming · 150 km around {site.id}
              </button>
            ) : null;
          })()}
        {receiver && (
          <button
            className="btn threat"
            title={receiver.osnmaEnabled ? 'OSNMA enabled: forged signals will be detected' : 'No OSNMA: the receiver will not notice'}
            onClick={() => trigger(`GNSS spoofing at ${receiver.id} (25 ns/s)`, { type: 'gnssSpoofing', receiverId: receiver.id, timeErrorRateNsPerS: 25 })}
          >
            GNSS spoofing · {receiver.id} {receiver.osnmaEnabled ? '(OSNMA on)' : '(no OSNMA)'}
          </button>
        )}
        {receiver && (
          <button
            className="btn threat"
            title="Meaconing: authentic Galileo signals recorded and re-broadcast with a growing delay — OSNMA tags stay valid; only an independent clock can tell"
            onClick={() =>
              trigger(`GNSS meaconing at ${receiver.id} (25 ns/s)`, {
                type: 'gnssSpoofing',
                receiverId: receiver.id,
                timeErrorRateNsPerS: 25,
                method: 'meaconing',
              })
            }
          >
            GNSS meaconing (replay) · {receiver.id}
          </button>
        )}
      </div>
      <h3 className="section">Infrastructure faults</h3>
      {gateways.map((gateway) => (
        <button
          key={gateway.id}
          className="btn"
          style={{ margin: 2 }}
          onClick={() => trigger(`${gateway.id} outage`, { type: 'gatewayOutage', nodeId: gateway.id })}
        >
          {gateway.id} outage
        </button>
      ))}
      {scenario.terrestrialLinks.map((link) => (
        <button key={link.id} className="btn" style={{ margin: 2 }} onClick={() => trigger(`${link.id} cut`, { type: 'terrestrialLinkCut', linkId: link.id })}>
          Cut {link.id}
        </button>
      ))}
      {receiver && (
        <>
          <button
            className="btn"
            style={{ margin: 2 }}
            onClick={() =>
              trigger(`${receiver.id} reception degradation`, { type: 'receiverDegradation', receiverId: receiver.id, suppressedSatelliteCount: 10 })
            }
          >
            Receiver degradation
          </button>
          {receiver.references.map((reference) => (
            <button
              key={reference.id}
              className="btn"
              style={{ margin: 2 }}
              onClick={() => trigger(`${reference.id} loss`, { type: 'timingReferenceLoss', receiverId: receiver.id, referenceId: reference.id })}
            >
              Lose {reference.id}
            </button>
          ))}
        </>
      )}
      {[...new Set(scenario.groundNodes.map((node) => node.siteId))].map((siteId) => (
        <button key={siteId} className="btn" style={{ margin: 2 }} onClick={() => trigger(`${siteId} power loss`, { type: 'sitePowerLoss', siteId })}>
          Power loss {siteId}
        </button>
      ))}
      {scenario.identities
        .filter((identity) => identity.status === 'trusted')
        .map((identity) => (
          <button
            key={identity.id}
            className="btn"
            style={{ margin: 2 }}
            onClick={() => trigger(`Revoke ${identity.id}`, { type: 'credentialRevocation', identityId: identity.id })}
          >
            Revoke {identity.id}
          </button>
        ))}
      <h3 className="section">Protected-message fixtures</h3>
      <div className="form-row">
        <label>Service</label>
        <select value={serviceId} onChange={(event) => setServiceId(event.target.value)}>
          {scenario.services.map((service) => (
            <option key={service.id} value={service.id}>
              {service.name}
            </option>
          ))}
        </select>
      </div>
      {FIXTURES.map((entry) => (
        <button key={entry.fixture} className="btn" style={{ margin: 2 }} onClick={() => void act(api.send(serviceId, entry.fixture))}>
          {entry.label}
        </button>
      ))}
    </div>
  );
}

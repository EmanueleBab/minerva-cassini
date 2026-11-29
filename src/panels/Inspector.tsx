// Right-hand inspector for the current selection: node, satellite, link (geometry, link health, both
// directions of the link budget) or message (the packet inspector). Values come from the engine
// snapshot; RF figures are modelled estimates and are labelled as such.

import type { DirectionalLinkMetrics, EngineSnapshot, LinkState, MessageRecord, Scenario, TraceEvent } from '../../shared/domain.ts';
import { api } from '../api.ts';
import { bitsPerSecond, errorMessage, fixed, seconds } from '../format.ts';
import type { Selection } from '../views/shared.ts';
import { PacketInspector } from './PacketInspector.tsx';
import { LinkHealth, Term } from './charts.tsx';

interface Props {
  snapshot: EngineSnapshot;
  scenario: Scenario;
  selection: Selection;
  selectedMessage: { message: MessageRecord; trace: TraceEvent[] } | null;
  onSelect: (selection: Selection) => void;
  onError: (message: string) => void;
}

function DirectionTable({ title, metrics }: { title: string; metrics: DirectionalLinkMetrics }) {
  return (
    <>
      <h3 className="section">
        {title}: {metrics.fromId} → {metrics.toId}
      </h3>
      <LinkHealth metrics={metrics} />
      <details className="raw-figures">
        <summary>Engineering figures</summary>
        <dl className="kv">
          <dt>Frequency</dt>
          <dd>
            {fixed(metrics.frequencyGHz, 0, 'GHz')} <span className="faint">(band representative)</span>
          </dd>
          <dt>Free-space loss</dt>
          <dd>{fixed(metrics.freeSpaceLossDb, 2, 'dB')}</dd>
          <dt>Rain rate (repr.)</dt>
          <dd>{fixed(metrics.rainRateMmPerHour, 1, 'mm/h')}</dd>
          <dt>Rain attenuation</dt>
          <dd>{fixed(metrics.rainAttenuationDb, 2, 'dB')}</dd>
          <dt>Cloud attenuation (P.840)</dt>
          <dd>{metrics.cloudAttenuationDb === null ? 'no ERA5 cloud data' : fixed(metrics.cloudAttenuationDb, 2, 'dB')}</dd>
          <dt>Scintillation fade (P.618, 1 % of time)</dt>
          <dd>{metrics.scintillationFadeDb === null ? 'no ERA5 humidity data' : fixed(metrics.scintillationFadeDb, 2, 'dB')}</dd>
          <dt>C/N0</dt>
          <dd>{fixed(metrics.carrierToNoiseDensityDbHz, 2, 'dBHz')}</dd>
          <dt>
            <Term k="esn0">Es/N0</Term>
          </dt>
          <dd>{fixed(metrics.esN0Db, 2, 'dB')}</dd>
          <dt>MODCOD</dt>
          <dd>{metrics.modcodId ?? '— (below threshold)'}</dd>
          <dt>Margin</dt>
          <dd>{fixed(metrics.marginDb, 2, 'dB')}</dd>
          <dt>Capacity</dt>
          <dd>{bitsPerSecond(metrics.capacityBitsPerSecond)}</dd>
          <dt>SINR / RSSI / PER</dt>
          <dd className="faint">Not modelled</dd>
        </dl>
      </details>
    </>
  );
}

function LinkInspector({ link }: { link: LinkState }) {
  return (
    <div>
      <h3 className="section">Link {link.id}</h3>
      <dl className="kv">
        <dt>Kind</dt>
        <dd>
          {link.kind}
          {link.band ? ` · ${link.band}` : ''}
          {link.interfaceId ? ` · ${link.interfaceId}` : ''}
        </dd>
        <dt>Eligible</dt>
        <dd>
          <span className={`badge ${link.eligible ? 'ok' : 'bad'}`}>{link.eligible ? 'yes' : 'no'}</span>
        </dd>
        <dt>Assigned / usable</dt>
        <dd>
          <span className={`badge ${link.active ? 'ok' : 'unknown'}`}>{link.active ? 'active' : 'not assigned'}</span>
        </dd>
        <dt>Range</dt>
        <dd>{fixed(link.rangeM / 1000, 1, 'km')}</dd>
        {link.kind !== 'terrestrial' ? (
          <>
            <dt>Range rate</dt>
            <dd>
              {link.rangeRateMps === null
                ? 'pending (next evaluation)'
                : `${link.rangeRateMps > 0 ? '+' : ''}${(link.rangeRateMps / 1000).toFixed(2)} km/s ${link.rangeRateMps > 0 ? 'receding' : 'approaching'}`}
            </dd>
            <dt>Doppler (downlink)</dt>
            <dd>{link.dopplerShiftHz === null ? '—' : `${link.dopplerShiftHz > 0 ? '+' : ''}${(link.dopplerShiftHz / 1000).toFixed(1)} kHz`}</dd>
          </>
        ) : null}
        <dt>Elevation / azimuth</dt>
        <dd>
          {fixed(link.elevationDeg, 2, '°')} / {fixed(link.azimuthDeg, 1, '°')}
        </dd>
        <dt>Propagation delay</dt>
        <dd>{fixed(link.propagationDelayMs, 3, 'ms')}</dd>
        <dt>Terrain</dt>
        <dd>
          <span className={`badge ${link.terrainEvidence === 'clear' ? 'ok' : link.terrainEvidence === 'obstructed' ? 'bad' : 'unknown'}`}>
            {link.terrainEvidence}
          </span>
        </dd>
      </dl>
      <h3 className="section">Eligibility reasons</h3>
      <ul>
        {link.reasons.map((reason) => (
          <li key={reason}>{reason}</li>
        ))}
      </ul>
      {link.notes.length > 0 && (
        <>
          <h3 className="section">Evidence notes</h3>
          <ul className="muted">
            {link.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </>
      )}
      {link.kind === 'ground-satellite' ? (
        <>
          <DirectionTable title="Uplink" metrics={link.forward} />
          <DirectionTable title="Downlink" metrics={link.reverse} />
          <p className="faint">All RF values are modelled estimates from the configured equipment parameters — not physical telemetry.</p>
        </>
      ) : (
        <dl className="kv">
          <dt>Capacity</dt>
          <dd>{bitsPerSecond(link.forward.capacityBitsPerSecond)}</dd>
        </dl>
      )}
    </div>
  );
}

export function Inspector({ snapshot, scenario, selection, selectedMessage, onSelect, onError }: Props) {
  const act = (operation: Promise<unknown>) => operation.catch((error: unknown) => onError(errorMessage(error)));
  if (!selection) {
    return <p className="muted">Select a node, satellite, link or message in any view, list or the packet trace.</p>;
  }
  if (selection.kind === 'message') {
    if (!selectedMessage) return <p className="muted">Loading {selection.id}…</p>;
    return <PacketInspector message={selectedMessage.message} trace={selectedMessage.trace} onSelectLink={(id) => onSelect({ kind: 'link', id })} />;
  }
  if (selection.kind === 'link') {
    const link = snapshot.links.find((candidate) => candidate.id === selection.id);
    return link ? (
      <LinkInspector link={link} />
    ) : (
      <p className="muted">
        Link {selection.id} does not exist at T+{seconds(snapshot.simTimeMs)} s (geometry changed or below horizon).
      </p>
    );
  }
  if (selection.kind === 'satellite') {
    const satellite = scenario.satellites.find((candidate) => candidate.id === selection.id);
    const state = snapshot.satellites.find((candidate) => candidate.id === selection.id);
    if (!satellite) return <p className="muted">Satellite {selection.id} is not in the scenario.</p>;
    const links = snapshot.links.filter((link) => link.nodeAId === satellite.id || link.nodeBId === satellite.id);
    const orbit = satellite.orbit;
    return (
      <div>
        <h3 className="section">{satellite.name}</h3>
        <dl className="kv">
          <dt>Identifier</dt>
          <dd>{satellite.id}</dd>
          <dt>Role</dt>
          <dd>
            {satellite.role}
            {satellite.role === 'navigation' ? ' (timing/PNT only — never a data relay)' : ''}
          </dd>
          <dt>Provenance</dt>
          <dd>
            <span className={`badge ${satellite.provenance}`}>{satellite.provenance}</span> {satellite.sourceId}
          </dd>
          <dt>Orbit class</dt>
          <dd>{satellite.orbitClass}</dd>
          <dt>Propagation model</dt>
          <dd>
            {orbit.kind === 'keplerian'
              ? `Two-body${orbit.applyJ2 ? ' + J2 secular' : ''}`
              : orbit.kind === 'sgp4-omm'
                ? 'SGP4/SDP4 (satellite.js) on GP mean elements'
                : 'Galileo ICD almanac'}
          </dd>
          <dt>Orbital epoch</dt>
          <dd>{orbit.kind === 'galileo-almanac' ? `t0a ${orbit.referenceTimeS} s, WNa ${orbit.referenceWeekModulo4}` : orbit.epochIso}</dd>
          {orbit.kind === 'sgp4-omm' && (
            <>
              <dt>Object</dt>
              <dd>
                {orbit.objectName} · NORAD {orbit.noradCatalogNumber} · COSPAR {orbit.objectId}
              </dd>
              <dt>n / e / i</dt>
              <dd>
                {orbit.meanMotionRevPerDay.toFixed(5)} rev/d / {orbit.eccentricity} / {orbit.inclinationDeg}°
              </dd>
              <dt>Payload parameters</dt>
              <dd className="faint">MINERVA payload template — orbit from CelesTrak GP</dd>
            </>
          )}
          {orbit.kind === 'keplerian' && (
            <>
              <dt>a / e / i</dt>
              <dd>
                {(orbit.semiMajorAxisM / 1000).toFixed(1)} km / {orbit.eccentricity} / {orbit.inclinationDeg}°
              </dd>
              <dt>RAAN / ω / M0</dt>
              <dd>
                {orbit.raanDeg.toFixed(2)}° / {orbit.argumentOfPerigeeDeg.toFixed(2)}° / {orbit.meanAnomalyDeg.toFixed(2)}°
              </dd>
            </>
          )}
          <dt>Coordinate system</dt>
          <dd>ECEF (GMST rotation)</dd>
          <dt>Position</dt>
          <dd>
            {state
              ? `${state.geodetic.latitudeDeg.toFixed(3)}°, ${state.geodetic.longitudeDeg.toFixed(3)}°, ${(state.geodetic.altitudeM / 1000).toFixed(1)} km`
              : '—'}
          </dd>
          <dt>Payload bands</dt>
          <dd>{satellite.bands.map((band) => `${band.band} (EIRP ${band.eirpDbw} dBW, G/T ${band.gOverTDbPerK} dB/K)`).join('; ') || 'none'}</dd>
          <dt>ISL</dt>
          <dd>{satellite.isl ? `${satellite.isl.interfaceType} → ${satellite.isl.neighbourSatelliteIds.join(', ')}` : 'none'}</dd>
          <dt>Accuracy</dt>
          <dd className="faint">Approximate prediction; not a precise ephemeris</dd>
        </dl>
        <div className="form-row" style={{ marginTop: 8 }}>
          <button className="btn" onClick={() => act(api.satellite({ action: satellite.enabled ? 'disable' : 'enable', satelliteId: satellite.id }))}>
            {satellite.enabled ? 'Disable' : 'Enable'}
          </button>
          <button className="btn danger" onClick={() => act(api.satellite({ action: 'remove', satelliteId: satellite.id }))}>
            Remove from scenario
          </button>
        </div>
        <h3 className="section">Links ({links.length})</h3>
        <table className="grid">
          <tbody>
            {links.map((link) => (
              <tr key={link.id} className="selectable" onClick={() => onSelect({ kind: 'link', id: link.id })}>
                <td className="mono">{link.id}</td>
                <td>
                  <span className={`badge ${link.active ? 'ok' : link.eligible ? 'unknown' : 'bad'}`}>
                    {link.active ? 'active' : link.eligible ? 'eligible' : 'ineligible'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  const node = scenario.groundNodes.find((candidate) => candidate.id === selection.id);
  if (!node) return <p className="muted">Node {selection.id} not found.</p>;
  const links = snapshot.links.filter((link) => link.nodeAId === node.id || link.nodeBId === node.id);
  const receivers = scenario.timingReceivers.filter((receiver) => receiver.nodeId === node.id);
  return (
    <div>
      <h3 className="section">{node.name}</h3>
      <dl className="kv">
        <dt>Identifier</dt>
        <dd>
          {node.id} ({node.kind})
        </dd>
        <dt>Site</dt>
        <dd>{node.siteId}</dd>
        <dt>Position</dt>
        <dd>
          {node.position.latitudeDeg.toFixed(4)}°, {node.position.longitudeDeg.toFixed(4)}°, {node.position.altitudeM} m
        </dd>
        <dt>Antennas</dt>
        <dd>{node.antennaCount}</dd>
        <dt>State</dt>
        <dd>
          <span className={`badge ${node.enabled ? 'ok' : 'bad'}`}>{node.enabled ? 'enabled' : 'disabled'}</span>
        </dd>
      </dl>
      <div className="form-row" style={{ marginTop: 8 }}>
        <button className="btn" onClick={() => act(api.node(node.id, !node.enabled))}>
          {node.enabled ? 'Disable node' : 'Enable node'}
        </button>
      </div>
      {node.interfaces.length > 0 && (
        <>
          <h3 className="section">Radio interfaces</h3>
          <table className="grid">
            <thead>
              <tr>
                <th>Interface</th>
                <th>Band</th>
                <th>EIRP</th>
                <th>G/T</th>
                <th>Rs</th>
                <th>Mode</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {node.interfaces.map((radio) => (
                <tr key={radio.id}>
                  <td className="mono">{radio.id}</td>
                  <td>{radio.band}</td>
                  <td className="mono">{radio.eirpDbw} dBW</td>
                  <td className="mono">{radio.gOverTDbPerK} dB/K</td>
                  <td className="mono">{(radio.uplinkSymbolRateBaud / 1e6).toFixed(2)} MBd</td>
                  <td>{radio.adaptation}</td>
                  <td>
                    <button className="btn small" onClick={() => act(api.radio(node.id, radio.id, !radio.enabled))}>
                      {radio.enabled ? 'Disable' : 'Enable'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {receivers.map((receiver) => {
        const state = snapshot.timing.find((candidate) => candidate.receiverId === receiver.id);
        return (
          <div key={receiver.id}>
            <h3 className="section">Timing — {receiver.name}</h3>
            {state ? (
              <>
                <dl className="kv">
                  <dt>Mode</dt>
                  <dd>
                    <span className={`badge ${state.mode}`}>{state.mode}</span> {state.selectedReferenceId ?? ''}
                  </dd>
                  <dt>Uncertainty (est.)</dt>
                  <dd>{fixed(state.estimatedUncertaintyNs, 1, 'ns')}</dd>
                  <dt>Holdover since</dt>
                  <dd>{state.holdoverStartedAtMs === null ? '—' : `T+${seconds(state.holdoverStartedAtMs)} s`}</dd>
                  <dt>Galileo expected</dt>
                  <dd>
                    {state.galileo.expectedSatelliteIds.length} ({state.galileo.geometrySource} geometry)
                  </dd>
                  <dt>Officially eligible</dt>
                  <dd>
                    {state.galileo.eligibleSatelliteIds.length} (status evidence: {state.galileo.statusEvidence})
                  </dd>
                  <dt>Observed</dt>
                  <dd>
                    {state.galileo.observedSatelliteIds.length} ({state.galileo.observationSource})
                  </dd>
                  <dt>Assessment</dt>
                  <dd>{state.galileo.classification.kind}</dd>
                </dl>
                <p className="muted">Evidence: {state.galileo.classification.evidence.join('; ')}</p>
                <ul className="faint">
                  {state.galileo.classification.limitations.map((limitation) => (
                    <li key={limitation}>{limitation}</li>
                  ))}
                </ul>
                <table className="grid">
                  <thead>
                    <tr>
                      <th>Reference</th>
                      <th>Available</th>
                      <th>Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {state.references.map((reference) => (
                      <tr key={reference.id}>
                        <td className="mono">{reference.id}</td>
                        <td>
                          <span className={`badge ${reference.available ? 'ok' : 'bad'}`}>{reference.available ? 'yes' : 'no'}</span>
                        </td>
                        <td>{reference.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ) : (
              <p className="muted">No timing state.</p>
            )}
          </div>
        );
      })}
      <h3 className="section">Links ({links.length})</h3>
      <table className="grid">
        <tbody>
          {links.map((link) => (
            <tr key={link.id} className="selectable" onClick={() => onSelect({ kind: 'link', id: link.id })}>
              <td className="mono">{link.id}</td>
              <td className="mono">{fixed(link.elevationDeg, 1, '°')}</td>
              <td>
                <span className={`badge ${link.active ? 'ok' : link.eligible ? 'unknown' : 'bad'}`}>
                  {link.active ? 'active' : link.eligible ? 'eligible' : 'ineligible'}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Design-mode scenario editor: place gateways on the map, remove them, set the run
// length, OSNMA on the timing receivers and the downtime cost of critical functions.
// Every edit is validated by the server and resets the engine.

import { useState } from 'react';
import type { Scenario } from '../../shared/domain.ts';
import { api } from '../api.ts';
import { errorMessage } from '../format.ts';

export function EditorPanel({
  scenario,
  placing,
  onPlacingChange,
  onError,
}: {
  scenario: Scenario;
  placing: boolean;
  onPlacingChange: (placing: boolean) => void;
  onError: (message: string) => void;
}) {
  const [costs, setCosts] = useState<Record<string, string>>({});
  const act = (operation: Promise<unknown>) => operation.catch((error: unknown) => onError(errorMessage(error)));
  const gateways = scenario.groundNodes.filter((node) => node.kind === 'gateway');

  return (
    <div className="editor">
      <div className="callout info">
        Design your own network: every change is validated and resets the simulation, so you can run or assess it straight away.
      </div>

      <h3 className="section">Gateways</h3>
      <button className={`btn ${placing ? 'primary' : ''}`} onClick={() => onPlacingChange(!placing)} aria-pressed={placing}>
        {placing ? 'Click on the World Map… (cancel)' : '＋ Place a gateway on the map'}
      </button>
      <div className="editor-list">
        {gateways.map((gateway) => (
          <div key={gateway.id} className="list-item">
            <span className="dot" style={{ background: gateway.enabled ? 'var(--ok)' : 'var(--bad)' }} />
            <span className="grow">
              <span className="mono">{gateway.id}</span>
              <span className="faint">
                {' '}
                {gateway.position.latitudeDeg.toFixed(2)}°, {gateway.position.longitudeDeg.toFixed(2)}° · {gateway.antennaCount} antennas
              </span>
            </span>
            <button
              className="btn small danger"
              onClick={() => void act(api.editScenario([{ op: 'removeGroundNode', nodeId: gateway.id }]))}
              aria-label={`Remove ${gateway.id}`}
            >
              Remove
            </button>
          </div>
        ))}
      </div>

      <h3 className="section">Run</h3>
      <div className="form-row">
        <label htmlFor="run-length">Duration</label>
        <select
          id="run-length"
          value={scenario.durationS}
          onChange={(event) => void act(api.editScenario([{ op: 'setRun', durationS: Number(event.target.value) }]))}
        >
          {[300, 600, 1200, 1800, 3600].map((seconds) => (
            <option key={seconds} value={seconds}>
              {seconds / 60} min
            </option>
          ))}
        </select>
      </div>

      <h3 className="section">Galileo timing protection</h3>
      {scenario.timingReceivers.map((receiver) => (
        <label key={receiver.id} className="toggle-row">
          <input
            type="checkbox"
            checked={receiver.osnmaEnabled}
            onChange={(event) => void act(api.editScenario([{ op: 'setOsnma', receiverId: receiver.id, enabled: event.target.checked }]))}
          />
          <span>
            OSNMA authentication on <span className="mono">{receiver.id}</span>
            <span className="faint"> — detects forged Galileo signals</span>
          </span>
        </label>
      ))}

      <h3 className="section">Cost of downtime (optional)</h3>
      <p className="faint">Enter your own figure per hour to see € exposure in the Overview and the report. Nothing is assumed by default.</p>
      {scenario.criticalConsumers.map((consumer) => {
        const value = costs[consumer.id] ?? (consumer.costPerHourEur === null ? '' : String(consumer.costPerHourEur));
        return (
          <div key={consumer.id} className="form-row">
            <label htmlFor={`cost-${consumer.id}`} className="grow">
              {consumer.name}
            </label>
            <input
              id={`cost-${consumer.id}`}
              type="number"
              min={0}
              placeholder="€/h"
              value={value}
              style={{ width: 90 }}
              onChange={(event) => setCosts((current) => ({ ...current, [consumer.id]: event.target.value }))}
              onBlur={() =>
                void act(
                  api.editScenario([
                    { op: 'setConsumerCost', consumerId: consumer.id, costPerHourEur: value.trim() === '' ? null : Math.max(0, Number(value)) },
                  ]),
                )
              }
            />
          </div>
        );
      })}
    </div>
  );
}

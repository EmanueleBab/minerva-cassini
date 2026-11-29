// Bottom panel tabs: packet trace (engine trace events), event log (by category) and message table.

import { useState } from 'react';
import type { EngineSnapshot, LogEntry } from '../../shared/domain.ts';
import { seconds } from '../format.ts';
import type { Selection } from '../views/shared.ts';

export function PacketTrace({ snapshot, selection, onSelect }: { snapshot: EngineSnapshot; selection: Selection; onSelect: (selection: Selection) => void }) {
  const [onlySelected, setOnlySelected] = useState(false);
  const [filter, setFilter] = useState('');
  const selectedId = selection?.kind === 'message' ? selection.id : null;
  const events = snapshot.trace
    .filter((event) => !onlySelected || event.messageId === selectedId)
    .filter(
      (event) =>
        filter === '' ||
        `${event.messageId} ${event.kind} ${event.summary} ${event.nodeId ?? ''} ${event.linkId ?? ''}`.toLowerCase().includes(filter.toLowerCase()),
    )
    .slice()
    .reverse();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="form-row" style={{ padding: '4px 8px', margin: 0 }}>
        <input
          type="search"
          style={{ width: 260 }}
          placeholder="Filter (message, event, node, link)…"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          aria-label="Filter trace"
        />
        <label className="list-item">
          <input type="checkbox" checked={onlySelected} onChange={(event) => setOnlySelected(event.target.checked)} />
          Selected message only
        </label>
        <span className="faint">Most recent {snapshot.trace.length} events of the run; full per-message lifecycle in the Route tab.</span>
      </div>
      <div style={{ overflow: 'auto', flex: 1 }}>
        <table className="grid">
          <thead>
            <tr>
              <th>No.</th>
              <th>Sim time (s)</th>
              <th>Message</th>
              <th>Attempt</th>
              <th>Event</th>
              <th>Node</th>
              <th>Link</th>
              <th>Summary</th>
            </tr>
          </thead>
          <tbody>
            {events.map((event) => (
              <tr
                key={event.sequence}
                className={`selectable ${event.messageId === selectedId ? 'selected' : ''}`}
                onClick={() => onSelect({ kind: 'message', id: event.messageId })}
              >
                <td className="mono">{event.sequence}</td>
                <td className="mono">{seconds(event.simTimeMs)}</td>
                <td className="mono">{event.messageId}</td>
                <td className="mono">{event.attemptId ?? ''}</td>
                <td>
                  <span
                    className={`badge ${event.kind === 'accepted' ? 'ok' : event.kind === 'rejected' || event.kind === 'dropped' || event.kind === 'hop-interrupted' || event.kind === 'no-route' ? 'bad' : ''}`}
                  >
                    {event.kind}
                  </span>
                </td>
                <td className="mono">{event.nodeId ?? ''}</td>
                <td className="mono">{event.linkId ?? ''}</td>
                <td>{event.summary}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function EventLog({ entries, categories }: { entries: LogEntry[]; categories: Array<LogEntry['category']> }) {
  const shown = entries
    .filter((entry) => categories.includes(entry.category))
    .slice()
    .reverse();
  return (
    <table className="grid">
      <thead>
        <tr>
          <th>Sim time (s)</th>
          <th>Category</th>
          <th>Event</th>
        </tr>
      </thead>
      <tbody>
        {shown.length === 0 && (
          <tr>
            <td colSpan={3} className="muted">
              No events yet.
            </td>
          </tr>
        )}
        {shown.map((entry, index) => (
          <tr key={`${entry.simTimeMs}-${index}`}>
            <td className="mono">{seconds(entry.simTimeMs)}</td>
            <td>{entry.category}</td>
            <td>{entry.message}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function MessageTable({ snapshot, selection, onSelect }: { snapshot: EngineSnapshot; selection: Selection; onSelect: (selection: Selection) => void }) {
  const selectedId = selection?.kind === 'message' ? selection.id : null;
  return (
    <table className="grid">
      <thead>
        <tr>
          <th>Message</th>
          <th>Service</th>
          <th>Created (s)</th>
          <th>Status</th>
          <th>Delay (ms)</th>
          <th>Size (B)</th>
          <th>Attempts</th>
          <th>Fixture</th>
          <th>Reason</th>
        </tr>
      </thead>
      <tbody>
        {snapshot.messages
          .slice()
          .reverse()
          .map((message) => (
            <tr
              key={message.id}
              className={`selectable ${message.id === selectedId ? 'selected' : ''}`}
              onClick={() => onSelect({ kind: 'message', id: message.id })}
            >
              <td className="mono">{message.id}</td>
              <td>{message.serviceId}</td>
              <td className="mono">{seconds(message.createdAtMs)}</td>
              <td>
                <span className={`badge ${message.status}`}>{message.status}</span>
              </td>
              <td className="mono">{message.completedAtMs === null ? '—' : (message.completedAtMs - message.createdAtMs).toFixed(2)}</td>
              <td className="mono">{message.transmittedBytes}</td>
              <td className="mono">{message.attempts.length}</td>
              <td>{message.fixture ?? ''}</td>
              <td>{message.statusReason}</td>
            </tr>
          ))}
      </tbody>
    </table>
  );
}

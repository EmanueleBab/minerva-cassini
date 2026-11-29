// Latest incident / security / timing alarm from the engine log, highlighted for
// a few simulated seconds after it happens.

import type { LogEntry } from '../../shared/domain.ts';

const ALARM = /Incident started|rejected at|holdover started|forged Galileo|no timing available/i;

export function AlertTicker({ log, simTimeMs }: { log: LogEntry[]; simTimeMs: number }) {
  const latest = [...log]
    .reverse()
    .find((entry) => (entry.category === 'incident' || entry.category === 'security' || entry.category === 'timing') && ALARM.test(entry.message));
  if (!latest) return <span className="alert-ticker idle">No alarms</span>;
  const fresh = simTimeMs - latest.simTimeMs < 8000;
  const icon = latest.category === 'security' ? '🛡' : latest.category === 'timing' ? '⏱' : '⚠';
  return (
    <span className={`alert-ticker ${fresh ? 'fresh' : ''}`} role="status" aria-live="polite" title={latest.message}>
      <span aria-hidden="true">{icon}</span> T+{(latest.simTimeMs / 1000).toFixed(0)} s · {latest.message}
    </span>
  );
}

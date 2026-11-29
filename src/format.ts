// Display formatting only. Unavailable values render as an explicit marker,
// never as zero.

export const UNAVAILABLE = '—';

export function fixed(value: number | null | undefined, digits = 1, unit = ''): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return UNAVAILABLE;
  return `${value.toFixed(digits)}${unit ? ` ${unit}` : ''}`;
}

export function bitsPerSecond(value: number | null | undefined): string {
  if (value === null || value === undefined) return UNAVAILABLE;
  if (value >= 1e9) return `${(value / 1e9).toFixed(2)} Gbit/s`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)} Mbit/s`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(1)} kbit/s`;
  return `${value.toFixed(0)} bit/s`;
}

export function simClock(simTimeMs: number, epochIso: string): string {
  const absolute = new Date(Date.parse(epochIso) + simTimeMs).toISOString().replace('T', ' ').slice(0, 19);
  return `T+${(simTimeMs / 1000).toFixed(3)} s · ${absolute} UTC`;
}

export function seconds(simTimeMs: number): string {
  return `${(simTimeMs / 1000).toFixed(3)}`;
}

export function percent(value: number | null | undefined, digits = 2): string {
  return value === null || value === undefined ? UNAVAILABLE : `${(value * 100).toFixed(digits)} %`;
}

export function hexDump(hex: string, bytesPerLine = 16): string {
  const lines: string[] = [];
  for (let offset = 0; offset < hex.length; offset += bytesPerLine * 2) {
    const chunk = hex.slice(offset, offset + bytesPerLine * 2);
    const pairs = chunk.match(/../g) ?? [];
    const ascii = pairs.map((pair) => {
      const code = parseInt(pair, 16);
      return code >= 32 && code < 127 ? String.fromCharCode(code) : '.';
    });
    lines.push(`${(offset / 2).toString(16).padStart(6, '0')}  ${pairs.join(' ').padEnd(bytesPerLine * 3 - 1)}  ${ascii.join('')}`);
  }
  return lines.join('\n');
}

/** A readable message for anything thrown or rejected (Error instances keep their message). */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

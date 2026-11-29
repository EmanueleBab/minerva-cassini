// Notice Advisory to Galileo Users (NAGU) import from the official GSC text
// distribution (NOTICE_ADVISORY_TO_GALILEO_USERS_NAGU_<n>.txt) and conversion
// into satellite unavailability windows. Type semantics follow the NAGU type
// table published at https://www.gsc-europa.eu/system-service-status/nagu-information.
// NAGUs document service events; they are never treated as evidence of attack.

export type NaguEffect = 'unavailable' | 'usable' | 'amends-reference' | 'cancels-reference' | 'system-service' | 'informational';

export interface NaguNotice {
  noticeId: string;
  type: string;
  subject: string;
  /** Galileo SVIDs affected (resolved via SPACE VEHICLE ID or the constellation table). */
  svids: number[];
  /** Satellite designations as written (e.g. GSAT0209) or ALL. */
  satellites: string[];
  startIso: string | null;
  endIso: string | null;
  referencedTo: string[];
  generatedIso: string | null;
  text: string;
  effect: NaguEffect;
  /** Satellite designations that could not be mapped to an SVID. */
  unresolved: string[];
}

function field(text: string, label: string): string | null {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`^${escaped}:\\s*(.*)$`, 'mi').exec(text);
  const value = match?.[1]?.trim();
  return value === undefined || value === '' ? null : value;
}

/** NAGU times are "YYYY-MM-DD HH:MM" UTC; "N/A" and "UNTIL FURTHER NOTICE" mean no time. */
function naguTime(raw: string | null): string | null {
  if (raw === null) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})/.exec(raw);
  if (!match) return null;
  const [, year, month, day, hour, minute] = match;
  return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute))).toISOString();
}

export function classifyNagu(type: string, subject: string, description: string): NaguEffect {
  const normalized = type.toUpperCase();
  if (/^(OSNMA|HAS|TIMING)\b/.test(normalized)) return 'system-service';
  if (/^CANCEL/.test(normalized)) return 'cancels-reference';
  if (/^(RESCH|EXTNS)/.test(normalized) || /END DATE/.test(normalized)) return 'amends-reference';
  if (/^(PLN_MANV|PLN_OUTAGE|PLN_UNUFN|UNP_UNUFN|UNP_SHTRCVR|DECOMMSNG)/.test(normalized)) return 'unavailable';
  if (/^(USABLE|USABINIT|AVAILINIT)/.test(normalized)) return 'usable';
  if (/^GENERAL/.test(normalized) && /UNAVAILABLE|REMOVED FROM ACTIVE SERVICE|NOT CONTRIBUTING/.test(`${subject} ${description}`.toUpperCase())) return 'unavailable';
  return 'informational';
}

/** Parses one official NAGU .txt file. `svidByName` maps GSATnnnn → SVID (from the constellation table). */
export function parseNaguText(text: string, svidByName: ReadonlyMap<string, number>): NaguNotice {
  const noticeId = field(text, 'NAGU NUMBER');
  const type = field(text, 'NAGU TYPE');
  if (!noticeId || !type) throw new Error('NAGU text lacks NAGU NUMBER / NAGU TYPE');
  const subject = field(text, 'NAGU SUBJECT') ?? '';
  const descriptionMatch = /EVENT DESCRIPTION:\s*([\s\S]*)$/i.exec(text);
  const description = descriptionMatch?.[1]?.replace(/\s+/g, ' ').trim() ?? '';
  // Designators are GSATnnnn; free text such as "ALL" or "ALL SATELLITES WITH USABINIT NAGU ISSUED" means system-wide.
  const affected = field(text, 'SATELLITE AFFECTED') ?? '';
  const designators = affected.toUpperCase().match(/GSAT\d{4}/g) ?? [];
  const satellites = designators.length > 0 ? designators : /\bALL\b/i.test(affected) ? ['ALL'] : [];
  const vehicleIds = (field(text, 'SPACE VEHICLE ID') ?? '').split(/[,\s]+/).filter((id) => /^\d+$/.test(id)).map(Number);
  const svids = new Set<number>(vehicleIds);
  const unresolved: string[] = [];
  if (vehicleIds.length === 0) {
    for (const name of designators) {
      const svid = svidByName.get(name.toUpperCase());
      if (svid === undefined) unresolved.push(name);
      else svids.add(svid);
    }
  }
  const generated = /DATE GENERATED \(UTC\):\s*(.*)$/im.exec(text)?.[1] ?? null;
  return {
    noticeId,
    type,
    subject,
    svids: [...svids].sort((a, b) => a - b),
    satellites,
    startIso: naguTime(field(text, 'START DATE EVENT (UTC)')),
    endIso: naguTime(field(text, 'END DATE EVENT (UTC)')),
    referencedTo: (field(text, 'NAGU REFERENCED TO') ?? '').split(/[,\s]+/).filter((id) => /^\d{7}$/.test(id)),
    generatedIso: naguTime(generated),
    text: description,
    effect: classifyNagu(type, subject, description),
    unresolved,
  };
}

export interface UnavailabilityWindow {
  svid: number;
  noticeId: string;
  startMs: number;
  /** +Infinity while open ("until further notice" with no later USABLE notice). */
  endMs: number;
  endSource: 'notice' | 'amending notice' | 'usable notice' | 'open';
}

/**
 * Resolves NAGU notices into per-satellite unavailability windows:
 * amendments (END DATE / RESCH / EXTNS) replace the referenced notice's times,
 * CANCEL removes it, and an open-ended outage closes at the first later USABLE
 * notice for the same satellite.
 */
export function naguUnavailabilityWindows(notices: readonly NaguNotice[]): UnavailabilityWindow[] {
  const byId = new Map(notices.map((notice) => [notice.noticeId, { ...notice }]));
  const amended = new Set<string>();
  const cancelled = new Set<string>();
  const ordered = [...byId.values()].sort((a, b) => a.noticeId.localeCompare(b.noticeId));
  for (const notice of ordered) {
    for (const reference of notice.referencedTo) {
      const target = byId.get(reference);
      if (!target) continue;
      if (notice.effect === 'cancels-reference') cancelled.add(reference);
      if (notice.effect === 'amends-reference') {
        if (notice.startIso) target.startIso = notice.startIso;
        if (notice.endIso) target.endIso = notice.endIso;
        amended.add(reference);
      }
    }
  }
  const usable = ordered.filter((notice) => notice.effect === 'usable' && notice.startIso !== null);
  const windows: UnavailabilityWindow[] = [];
  for (const notice of ordered) {
    if (notice.effect !== 'unavailable' || cancelled.has(notice.noticeId) || notice.startIso === null) continue;
    const startMs = Date.parse(notice.startIso);
    for (const svid of notice.svids) {
      let endMs = Number.POSITIVE_INFINITY;
      let endSource: UnavailabilityWindow['endSource'] = 'open';
      if (notice.endIso) {
        endMs = Date.parse(notice.endIso);
        endSource = amended.has(notice.noticeId) ? 'amending notice' : 'notice';
      } else {
        const recovery = usable.find((candidate) => candidate.svids.includes(svid) && Date.parse(candidate.startIso ?? '') > startMs);
        if (recovery?.startIso) {
          endMs = Date.parse(recovery.startIso);
          endSource = 'usable notice';
        }
      }
      windows.push({ svid, noticeId: notice.noticeId, startMs, endMs, endSource });
    }
  }
  return windows;
}

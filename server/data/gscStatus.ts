// Galileo constellation status import from the GSC "Constellation Information"
// web page (https://www.gsc-europa.eu/system-service-status/constellation-information).
// The page is the authoritative human-readable table; this converts its first
// table (Satellite Name | SV ID | Clock | Status | Active NAGU | NAGU Type | Subject)
// into the JSON form the engine consumes. The table reflects the status at the
// moment of retrieval only.

export interface GalileoStatusRow {
  svid: number;
  satelliteName: string;
  clock: string;
  status: string;
  activeNagu: string | null;
  naguType: string | null;
  naguSubject: string | null;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)));
}

function cellText(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, ' ')).replace(/[\s\u00a0\u2011]+/g, ' ').trim();
}

export function parseGscConstellationHtml(html: string): GalileoStatusRow[] {
  const table = /<table[\s\S]*?<\/table>/i.exec(html)?.[0];
  if (!table) throw new Error('No table found in constellation information page');
  const rows: GalileoStatusRow[] = [];
  for (const row of table.match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
    const cells = (row.match(/<td[\s\S]*?<\/td>/gi) ?? []).map(cellText);
    if (cells.length < 4) continue;
    const [name, svidText, clock, status, nagu, naguType, naguSubject] = cells;
    const svidMatch = /^E(\d{2})$/.exec(svidText ?? '');
    if (!name || !svidMatch?.[1] || !status) continue;
    const optional = (value: string | undefined) => (value && /\w/.test(value) ? value : null);
    rows.push({
      svid: Number(svidMatch[1]),
      satelliteName: name,
      clock: clock ?? '',
      status,
      activeNagu: optional(nagu),
      naguType: optional(naguType),
      naguSubject: optional(naguSubject),
    });
  }
  if (rows.length === 0) throw new Error('Constellation table has no satellite rows');
  return rows;
}

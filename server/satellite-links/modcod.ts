// DVB-S2 normal-frame (64 800-bit FECFRAME) MODCODs. Spectral efficiency
// (information bits per symbol, no pilots) and ideal Es/N0 for quasi-error-free
// operation (PER = 1e-7, AWGN) — all 28 rows of ETSI EN 302 307-1 V1.4.1
// (2014-11), Table 13, checked against the official PDF on 2026-11-28
// (https://www.etsi.org/deliver/etsi_en/302300_302399/30230701/01.04.01_60/en_30230701v010401p.pdf).
// Above threshold the packet error rate is treated as negligible (QEF
// assumption) and is not modelled further. The table assumes perfect
// synchronisation; real modems need an implementation margin (below).

export interface Modcod {
  id: string;
  spectralEfficiencyBitsPerSymbol: number;
  idealEsN0ThresholdDb: number;
}

const TABLE_13: readonly Modcod[] = [
  { id: 'QPSK 1/4', spectralEfficiencyBitsPerSymbol: 0.490243, idealEsN0ThresholdDb: -2.35 },
  { id: 'QPSK 1/3', spectralEfficiencyBitsPerSymbol: 0.656448, idealEsN0ThresholdDb: -1.24 },
  { id: 'QPSK 2/5', spectralEfficiencyBitsPerSymbol: 0.789412, idealEsN0ThresholdDb: -0.3 },
  { id: 'QPSK 1/2', spectralEfficiencyBitsPerSymbol: 0.988858, idealEsN0ThresholdDb: 1.0 },
  { id: 'QPSK 3/5', spectralEfficiencyBitsPerSymbol: 1.188304, idealEsN0ThresholdDb: 2.23 },
  { id: 'QPSK 2/3', spectralEfficiencyBitsPerSymbol: 1.322253, idealEsN0ThresholdDb: 3.1 },
  { id: 'QPSK 3/4', spectralEfficiencyBitsPerSymbol: 1.487473, idealEsN0ThresholdDb: 4.03 },
  { id: 'QPSK 4/5', spectralEfficiencyBitsPerSymbol: 1.587196, idealEsN0ThresholdDb: 4.68 },
  { id: 'QPSK 5/6', spectralEfficiencyBitsPerSymbol: 1.654663, idealEsN0ThresholdDb: 5.18 },
  { id: 'QPSK 8/9', spectralEfficiencyBitsPerSymbol: 1.766451, idealEsN0ThresholdDb: 6.2 },
  { id: 'QPSK 9/10', spectralEfficiencyBitsPerSymbol: 1.788612, idealEsN0ThresholdDb: 6.42 },
  { id: '8PSK 3/5', spectralEfficiencyBitsPerSymbol: 1.779991, idealEsN0ThresholdDb: 5.5 },
  { id: '8PSK 2/3', spectralEfficiencyBitsPerSymbol: 1.980636, idealEsN0ThresholdDb: 6.62 },
  { id: '8PSK 3/4', spectralEfficiencyBitsPerSymbol: 2.228124, idealEsN0ThresholdDb: 7.91 },
  { id: '8PSK 5/6', spectralEfficiencyBitsPerSymbol: 2.478562, idealEsN0ThresholdDb: 9.35 },
  { id: '8PSK 8/9', spectralEfficiencyBitsPerSymbol: 2.646012, idealEsN0ThresholdDb: 10.69 },
  { id: '8PSK 9/10', spectralEfficiencyBitsPerSymbol: 2.679207, idealEsN0ThresholdDb: 10.98 },
  { id: '16APSK 2/3', spectralEfficiencyBitsPerSymbol: 2.637201, idealEsN0ThresholdDb: 8.97 },
  { id: '16APSK 3/4', spectralEfficiencyBitsPerSymbol: 2.966728, idealEsN0ThresholdDb: 10.21 },
  { id: '16APSK 4/5', spectralEfficiencyBitsPerSymbol: 3.165623, idealEsN0ThresholdDb: 11.03 },
  { id: '16APSK 5/6', spectralEfficiencyBitsPerSymbol: 3.300184, idealEsN0ThresholdDb: 11.61 },
  { id: '16APSK 8/9', spectralEfficiencyBitsPerSymbol: 3.523143, idealEsN0ThresholdDb: 12.89 },
  { id: '16APSK 9/10', spectralEfficiencyBitsPerSymbol: 3.567342, idealEsN0ThresholdDb: 13.13 },
  { id: '32APSK 3/4', spectralEfficiencyBitsPerSymbol: 3.703295, idealEsN0ThresholdDb: 12.73 },
  { id: '32APSK 4/5', spectralEfficiencyBitsPerSymbol: 3.951571, idealEsN0ThresholdDb: 13.64 },
  { id: '32APSK 5/6', spectralEfficiencyBitsPerSymbol: 4.11954, idealEsN0ThresholdDb: 14.28 },
  { id: '32APSK 8/9', spectralEfficiencyBitsPerSymbol: 4.397854, idealEsN0ThresholdDb: 15.69 },
  { id: '32APSK 9/10', spectralEfficiencyBitsPerSymbol: 4.453027, idealEsN0ThresholdDb: 16.05 },
];

/**
 * Table 13 sorted by spectral efficiency. Thresholds are NOT monotonic in efficiency
 * (e.g. 8PSK 3/5 needs less Es/N0 than QPSK 9/10), so ACM selects the most efficient
 * feasible MODCOD, not the last feasible row in table order.
 */
export const DVB_S2_MODCODS: readonly Modcod[] = [...TABLE_13].sort((a, b) => a.spectralEfficiencyBitsPerSymbol - b.spectralEfficiencyBitsPerSymbol);

export function findModcod(id: string): Modcod {
  const modcod = DVB_S2_MODCODS.find((candidate) => candidate.id === id);
  if (!modcod) throw new Error(`Unknown MODCOD ${id}`);
  return modcod;
}

/** Implementation margin added to the ideal thresholds (fictional equipment assumption). */
export const IMPLEMENTATION_MARGIN_DB = 1.0;

export interface ModcodSelection {
  modcod: Modcod | null;
  /** Es/N0 minus (threshold + implementation margin) of the selected (or lowest) MODCOD. */
  marginDb: number;
}

export function selectAdaptiveModcod(esN0Db: number): ModcodSelection {
  let selected: Modcod | null = null;
  for (const candidate of DVB_S2_MODCODS) {
    if (esN0Db >= candidate.idealEsN0ThresholdDb + IMPLEMENTATION_MARGIN_DB) selected = candidate;
  }
  const reference = selected ?? DVB_S2_MODCODS[0];
  if (!reference) throw new Error('MODCOD table is empty');
  return { modcod: selected, marginDb: esN0Db - reference.idealEsN0ThresholdDb - IMPLEMENTATION_MARGIN_DB };
}

export function evaluateConstantModcod(esN0Db: number, modcodId: string): ModcodSelection {
  const modcod = findModcod(modcodId);
  const marginDb = esN0Db - modcod.idealEsN0ThresholdDb - IMPLEMENTATION_MARGIN_DB;
  return { modcod: marginDb >= 0 ? modcod : null, marginDb };
}

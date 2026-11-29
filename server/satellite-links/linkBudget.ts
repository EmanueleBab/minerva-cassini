// Simplified, documented RF link budget for comparative simulation (not
// certified RF design). C/N0 = EIRP − FSPL − A_rain − L_other + G/T − k.
// Rain-induced sky-noise increase, gaseous/cloud attenuation, interference
// (SINR) and RSSI are NOT modelled and are reported as Not Modelled.

import type { AdaptationMode, Band } from '../../shared/domain.ts';
import { SPEED_OF_LIGHT_M_PER_S } from '../orbital/frames.ts';
import { evaluateConstantModcod, selectAdaptiveModcod, type ModcodSelection } from './modcod.ts';

const BOLTZMANN_DBW_PER_K_PER_HZ = -228.6;
/** Fixed pointing + polarisation + feeder losses for the fictional equipment. */
export const OTHER_LOSSES_DB = 1.5;

/** Representative frequency per band; both link directions are evaluated at it (documented simplification). */
export const BAND_FREQUENCY_GHZ: Record<Band, number> = { Ka: 20, Ku: 12 };

export function freeSpacePathLossDb(rangeM: number, frequencyGHz: number): number {
  return 20 * Math.log10((4 * Math.PI * rangeM * frequencyGHz * 1e9) / SPEED_OF_LIGHT_M_PER_S);
}

export interface LinkBudgetInput {
  rangeM: number;
  frequencyGHz: number;
  transmitterEirpDbw: number;
  receiverGOverTDbPerK: number;
  symbolRateBaud: number;
  rainAttenuationDb: number;
  adaptation: AdaptationMode;
  ccmModcodId: string | null;
}

export interface LinkBudgetResult {
  freeSpaceLossDb: number;
  carrierToNoiseDensityDbHz: number;
  esN0Db: number;
  selection: ModcodSelection;
  capacityBitsPerSecond: number;
}

export function evaluateLinkBudget(input: LinkBudgetInput): LinkBudgetResult {
  const freeSpaceLossDb = freeSpacePathLossDb(input.rangeM, input.frequencyGHz);
  const carrierToNoiseDensityDbHz =
    input.transmitterEirpDbw - freeSpaceLossDb - input.rainAttenuationDb - OTHER_LOSSES_DB + input.receiverGOverTDbPerK - BOLTZMANN_DBW_PER_K_PER_HZ;
  const esN0Db = carrierToNoiseDensityDbHz - 10 * Math.log10(input.symbolRateBaud);
  let selection: ModcodSelection;
  if (input.adaptation === 'ACM') {
    selection = selectAdaptiveModcod(esN0Db);
  } else {
    if (input.ccmModcodId === null) throw new Error('CCM interface requires a MODCOD');
    selection = evaluateConstantModcod(esN0Db, input.ccmModcodId);
  }
  const capacityBitsPerSecond = selection.modcod ? input.symbolRateBaud * selection.modcod.spectralEfficiencyBitsPerSymbol : 0;
  return { freeSpaceLossDb, carrierToNoiseDensityDbHz, esN0Db, selection, capacityBitsPerSecond };
}

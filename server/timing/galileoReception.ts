// Galileo reception assessment for a timing receiver. Four sets are kept
// separate: geometrically expected, officially eligible, observed (recorded or
// simulated) and synthetic perturbations. Classification is deliberately
// conservative: reduced reception is reported as degradation, never as proven
// jamming, and OSNMA authentication is reported as not evaluated.

import type { AnomalyClassification, GalileoReceptionState, GeodeticPosition, Provenance } from '../../shared/domain.ts';
import { lookAngles, type Vector3 } from '../orbital/frames.ts';

export interface NavigationSatellitePosition {
  id: string;
  svid: number;
  ecefM: Vector3;
}

export interface GalileoReceptionInputs {
  receiverPosition: GeodeticPosition;
  elevationMaskDeg: number;
  satellites: NavigationSatellitePosition[];
  geometrySource: Provenance;
  /** svid -> healthy; null when no official status dataset is loaded. */
  officialHealth: ReadonlyMap<number, boolean> | null;
  /** Recorded observation set (svids) at this epoch; null when no recording covers it. */
  recordedSvids: ReadonlySet<number> | null;
  /** Synthetic incident: number of otherwise-observed satellites removed from reception. */
  suppressedSatelliteCount: number;
  /** Deterministic (seeded) ordering deciding which satellites a degradation removes first. */
  suppressionRank: (satelliteId: string) => number;
}

export function assessGalileoReception(inputs: GalileoReceptionInputs): GalileoReceptionState {
  const expected = inputs.satellites
    .map((satellite) => ({ satellite, elevationDeg: lookAngles(inputs.receiverPosition, satellite.ecefM).elevationDeg }))
    .filter((entry) => entry.elevationDeg >= inputs.elevationMaskDeg)
    .sort((a, b) => b.elevationDeg - a.elevationDeg)
    .map((entry) => entry.satellite);

  const eligible = inputs.officialHealth ? expected.filter((satellite) => inputs.officialHealth?.get(satellite.svid) === true) : expected;

  const observationSource = inputs.recordedSvids ? 'recorded' : 'simulated';
  const observedBase = inputs.recordedSvids ? eligible.filter((satellite) => inputs.recordedSvids?.has(satellite.svid)) : eligible;
  const suppressed = new Set(
    [...observedBase]
      .sort((a, b) => inputs.suppressionRank(a.id) - inputs.suppressionRank(b.id))
      .slice(0, inputs.suppressedSatelliteCount)
      .map((satellite) => satellite.id),
  );
  const observed = observedBase.filter((satellite) => !suppressed.has(satellite.id));

  const classification = classify(
    expected.length,
    eligible.length,
    observed.length,
    inputs.officialHealth !== null,
    observationSource,
    inputs.suppressedSatelliteCount > 0,
  );
  return {
    expectedSatelliteIds: expected.map((satellite) => satellite.id),
    eligibleSatelliteIds: eligible.map((satellite) => satellite.id),
    observedSatelliteIds: observed.map((satellite) => satellite.id),
    geometrySource: inputs.geometrySource,
    statusEvidence: inputs.officialHealth ? 'official' : 'missing',
    observationSource,
    classification,
  };
}

function classify(
  expected: number,
  eligible: number,
  observed: number,
  hasOfficialStatus: boolean,
  observationSource: 'recorded' | 'simulated',
  syntheticPerturbation: boolean,
): AnomalyClassification {
  const evidence = [`expected ${expected}`, `eligible ${eligible}`, `observed ${observed} (${observationSource})`];
  const limitations = ['OSNMA navigation-message authentication not evaluated (no verified implementation bundled)'];
  if (!hasOfficialStatus) limitations.push('No official constellation status loaded: eligibility equals geometric expectation');
  if (observationSource === 'simulated') limitations.push('Observations are simulated from eligibility, not recorded measurements');
  if (syntheticPerturbation) evidence.push('synthetic receiver degradation incident active');

  if (expected === 0) return { kind: 'Insufficient evidence', evidence, limitations };
  if (observed < eligible) {
    limitations.push('Reduced reception alone cannot distinguish interference, obstruction or receiver fault');
    return { kind: 'Unexpected reception degradation', evidence, limitations };
  }
  if (hasOfficialStatus && eligible < expected) {
    return {
      kind: 'Documented satellite service disruption',
      evidence: [...evidence, `${expected - eligible} expected satellites not healthy per official status`],
      limitations,
    };
  }
  return { kind: 'Nominal reception', evidence, limitations };
}

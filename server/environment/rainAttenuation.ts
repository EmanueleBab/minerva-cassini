// Rain attenuation: specific attenuation from ITU-R P.838-3 (γR = k·R^α) and a
// deterministic slant-path estimate using the P.618 slant-path geometry
// Ls = (hR − hs) / sin θ (valid for θ ≥ 5°).
//
// Source: Recommendation ITU-R P.838-3 (03/2005), "Specific attenuation model for
// rain for use in prediction methods", eqs. (1)–(5) and Tables 1–4, checked against
// the official PDF (https://www.itu.int/rec/R-REC-P.838-3-200503-I/en) on 2026-11-28.
// The regression reproduces every row of the recommendation's Table 5 from 1 to
// 700 GHz within 0.12 % (the rounding of the 4-figure table; tests/models.test.ts).
//
//  * k and α from the curve-fit equations (2)/(3), valid 1–1 000 GHz.
//  * Polarisation combination per eq. (4)/(5); satellite links use circular
//    polarisation (τ = 45°).
//  * The P.618 horizontal/vertical reduction factors and the statistical
//    exceedance prediction (A0.01 scaling) are NOT implemented. The result is a
//    path attenuation for one representative rain rate, not an availability
//    statistic.

export interface RainCoefficients {
  kH: number;
  alphaH: number;
  kV: number;
  alphaV: number;
}

interface RegressionCoefficients {
  a: readonly number[];
  b: readonly number[];
  c: readonly number[];
  m: number;
  constant: number;
}

// Tables 1–4 of ITU-R P.838-3.
const K_H: RegressionCoefficients = {
  a: [-5.3398, -0.35351, -0.23789, -0.94158],
  b: [-0.10008, 1.2697, 0.86036, 0.64552],
  c: [1.13098, 0.454, 0.15354, 0.16817],
  m: -0.18961,
  constant: 0.71147,
};
const K_V: RegressionCoefficients = {
  a: [-3.80595, -3.44965, -0.39902, 0.50167],
  b: [0.56934, -0.22911, 0.73042, 1.07319],
  c: [0.81061, 0.51059, 0.11899, 0.27195],
  m: -0.16398,
  constant: 0.63297,
};
const ALPHA_H: RegressionCoefficients = {
  a: [-0.14318, 0.29591, 0.32177, -5.3761, 16.1721],
  b: [1.82442, 0.77564, 0.63773, -0.9623, -3.2998],
  c: [-0.55187, 0.19822, 0.13164, 1.47828, 3.4399],
  m: 0.67849,
  constant: -1.95537,
};
const ALPHA_V: RegressionCoefficients = {
  a: [-0.07771, 0.56727, -0.20238, -48.2991, 48.5833],
  b: [2.3384, 0.95545, 1.1452, 0.791669, 0.791459],
  c: [-0.76284, 0.54039, 0.26809, 0.116226, 0.116479],
  m: -0.053739,
  constant: 0.83433,
};

function regression(coefficients: RegressionCoefficients, frequencyGHz: number): number {
  const x = Math.log10(frequencyGHz);
  let sum = coefficients.m * x + coefficients.constant;
  coefficients.a.forEach((a, index) => {
    const b = coefficients.b[index] ?? 0;
    const c = coefficients.c[index] ?? 1;
    sum += a * Math.exp(-(((x - b) / c) ** 2));
  });
  return sum;
}

export const P838_VALID_RANGE_GHZ = { min: 1, max: 1000 } as const;

/** Horizontal and vertical k, α at `frequencyGHz` from eqs. (2) and (3). */
export function p838PolarisationCoefficients(frequencyGHz: number): RainCoefficients {
  if (!(frequencyGHz >= P838_VALID_RANGE_GHZ.min && frequencyGHz <= P838_VALID_RANGE_GHZ.max)) {
    throw new Error(`ITU-R P.838-3 is defined for 1–1 000 GHz (got ${frequencyGHz} GHz)`);
  }
  return {
    kH: 10 ** regression(K_H, frequencyGHz),
    alphaH: regression(ALPHA_H, frequencyGHz),
    kV: 10 ** regression(K_V, frequencyGHz),
    alphaV: regression(ALPHA_V, frequencyGHz),
  };
}

export function rainCoefficients(frequencyGHz: number, elevationDeg: number, polarisationTiltDeg: number): { k: number; alpha: number } {
  const tabulated = p838PolarisationCoefficients(frequencyGHz);
  const cosSqElevation = Math.cos((elevationDeg * Math.PI) / 180) ** 2;
  const cos2Tau = Math.cos((2 * polarisationTiltDeg * Math.PI) / 180);
  const k = (tabulated.kH + tabulated.kV + (tabulated.kH - tabulated.kV) * cosSqElevation * cos2Tau) / 2;
  const alpha =
    (tabulated.kH * tabulated.alphaH +
      tabulated.kV * tabulated.alphaV +
      (tabulated.kH * tabulated.alphaH - tabulated.kV * tabulated.alphaV) * cosSqElevation * cos2Tau) /
    (2 * k);
  return { k, alpha };
}

export function specificRainAttenuationDbPerKm(frequencyGHz: number, rainRateMmPerHour: number, elevationDeg: number): number {
  if (rainRateMmPerHour <= 0) return 0;
  const { k, alpha } = rainCoefficients(frequencyGHz, elevationDeg, 45);
  return k * rainRateMmPerHour ** alpha;
}

export function slantPathLengthKm(rainHeightKm: number, stationAltitudeKm: number, elevationDeg: number): number {
  if (rainHeightKm <= stationAltitudeKm) return 0;
  if (elevationDeg < 5) throw new Error('Slant-path geometry is only implemented for elevation ≥ 5°');
  return (rainHeightKm - stationAltitudeKm) / Math.sin((elevationDeg * Math.PI) / 180);
}

export interface RainPathAttenuation {
  specificAttenuationDbPerKm: number;
  slantPathKm: number;
  pathAttenuationDb: number;
}

export function rainPathAttenuation(
  frequencyGHz: number,
  rainRateMmPerHour: number,
  elevationDeg: number,
  rainHeightKm: number,
  stationAltitudeKm: number,
): RainPathAttenuation {
  const specificAttenuationDbPerKm = specificRainAttenuationDbPerKm(frequencyGHz, rainRateMmPerHour, elevationDeg);
  const slantPathKm = slantPathLengthKm(rainHeightKm, stationAltitudeKm, Math.max(elevationDeg, 5));
  return { specificAttenuationDbPerKm, slantPathKm, pathAttenuationDb: specificAttenuationDbPerKm * slantPathKm };
}

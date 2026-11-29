// Cloud attenuation per Recommendation ITU-R P.840 (Rayleigh approximation, valid up to 200 GHz):
//   specific attenuation coefficient K_l(f, T) from the double-Debye model of the dielectric
//   permittivity of water, and slant-path attenuation A = L · K_l / sin(θ) for elevation θ ≥ 5°,
//   with L the total columnar content of cloud liquid water (kg/m² = mm).
// P.840 recommends T = 273.15 K when the liquid water content comes from statistics or reanalysis.
// Input L here is ERA5 total_column_cloud_liquid_water (Copernicus C3S), nearest grid point, hourly.

export const P840_REFERENCE_TEMPERATURE_K = 273.15;

/** K_l in (dB/km)/(g/m³), equivalently dB per kg/m² of columnar liquid water at zenith. */
export function cloudSpecificCoefficient(frequencyGHz: number, temperatureK = P840_REFERENCE_TEMPERATURE_K): number {
  if (!(frequencyGHz > 0 && frequencyGHz <= 200)) throw new Error(`P.840 is valid up to 200 GHz (got ${frequencyGHz} GHz)`);
  const theta = 300 / temperatureK;
  const epsilon0 = 77.66 + 103.3 * (theta - 1);
  const epsilon1 = 0.0671 * epsilon0;
  const epsilon2 = 3.52;
  const fp = 20.2 - 146 * (theta - 1) + 316 * (theta - 1) ** 2; // principal relaxation frequency, GHz
  const fs = 39.8 * fp; // secondary relaxation frequency, GHz
  const f = frequencyGHz;
  const epsilonImag = (f * (epsilon0 - epsilon1)) / (fp * (1 + (f / fp) ** 2)) + (f * (epsilon1 - epsilon2)) / (fs * (1 + (f / fs) ** 2));
  const epsilonReal = (epsilon0 - epsilon1) / (1 + (f / fp) ** 2) + (epsilon1 - epsilon2) / (1 + (f / fs) ** 2) + epsilon2;
  const eta = (2 + epsilonReal) / epsilonImag;
  return (0.819 * f) / (epsilonImag * (1 + eta ** 2));
}

/** Slant-path cloud attenuation (dB); elevation is clamped to the 5° lower validity limit. */
export function cloudPathAttenuationDb(frequencyGHz: number, liquidWaterKgPerM2: number, elevationDeg: number): number {
  if (liquidWaterKgPerM2 <= 0) return 0;
  const elevationRad = (Math.max(5, elevationDeg) * Math.PI) / 180;
  return (liquidWaterKgPerM2 * cloudSpecificCoefficient(frequencyGHz)) / Math.sin(elevationRad);
}

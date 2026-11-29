// Tropospheric amplitude scintillation per Recommendation ITU-R P.618-14 § 2.4.1 (elevation ≥ 5°,
// 4–55 GHz), with the wet refractivity N_wet from Recommendation ITU-R P.453-14 eqs (4), (8), (9).
// Equations were checked against the text of both Recommendations (retrieved 2026-11-29 from itu.int).
//
// P.618 is a statistical method: A_s(p) is the fade depth exceeded p % of the time. MINERVA applies it
// as an additional loss at a configurable time percentage (default 1 %), i.e. as a fade margin, not as
// an instantaneous fluctuation. Surface temperature and humidity come from ERA5 (mean over the fetched
// window — P.618 asks for monthly or longer averages; documented deviation).

/** P.453 eq (9) with the water enhancement factor EF_water: saturation vapour pressure (hPa). */
export function saturationVapourPressureHpa(temperatureC: number, pressureHpa = 1013.25): number {
  const enhancement = 1 + 1e-4 * (7.2 + pressureHpa * (0.032 + 5.9e-6 * temperatureC ** 2));
  const [a, b, c, d] = [6.1121, 18.678, 257.14, 234.5];
  return enhancement * a * Math.exp(((b - temperatureC / d) * temperatureC) / (temperatureC + c));
}

/** P.453 eq (4): N_wet = 72·e/T + 3.75×10⁵·e/T² with e = e_s(dewpoint) (eq (8) with H from the dewpoint). */
export function wetRefractivity(temperatureK: number, dewpointK: number): number {
  const vapourPressureHpa = saturationVapourPressureHpa(dewpointK - 273.15);
  return (72 * vapourPressureHpa) / temperatureK + (3.75e5 * vapourPressureHpa) / temperatureK ** 2;
}

export interface ScintillationInput {
  frequencyGHz: number;
  elevationDeg: number;
  antennaDiameterM: number;
  /** Antenna efficiency; 0.5 is the conservative P.618 default when unknown. */
  antennaEfficiency?: number;
  wetRefractivity: number;
  timePercent: number;
}

/** P.618-14 eqs (42)–(49): fade depth (dB) exceeded `timePercent` % of the time. */
export function scintillationFadeDb(input: ScintillationInput): number {
  const { frequencyGHz: f, antennaDiameterM, wetRefractivity: nWet, timePercent: p } = input;
  if (f < 4 || f > 55) throw new Error(`P.618 scintillation is valid for 4–55 GHz (got ${f})`);
  if (!(p > 0.01 && p <= 50)) throw new Error(`time percentage must be in (0.01, 50] (got ${p})`);
  const elevationRad = (Math.max(5, input.elevationDeg) * Math.PI) / 180;
  const sinTheta = Math.sin(elevationRad);
  const sigmaRef = 3.6e-3 + 1e-4 * nWet; // (42)
  const pathLengthM = (2 * 1000) / (Math.sqrt(sinTheta ** 2 + 2.35e-4) + sinTheta); // (43), h_L = 1 000 m
  const effectiveDiameterM = Math.sqrt(input.antennaEfficiency ?? 0.5) * antennaDiameterM; // (44)
  const x = (1.22 * effectiveDiameterM ** 2 * f) / pathLengthM; // (46)
  const argument = 3.86 * (x ** 2 + 1) ** (11 / 12) * Math.sin((11 / 6) * Math.atan(1 / x)) - 7.08 * x ** (5 / 6); // (45)
  if (argument <= 0) return 0; // large antenna: averaging removes the scintillation
  const sigma = (sigmaRef * f ** (7 / 12) * Math.sqrt(argument)) / sinTheta ** 1.2; // (47)
  const logP = Math.log10(p);
  const timeFactor = -0.061 * logP ** 3 + 0.072 * logP ** 2 - 1.71 * logP + 3.0; // (48)
  return timeFactor * sigma; // (49)
}

export interface SurfaceSample {
  timeIso: string;
  temperatureK: number;
  dewpointK: number;
}

/** CDS time-series CSV with columns valid_time, t2m, d2m (Kelvin). */
export function parseEra5SurfaceCsv(csv: string): SurfaceSample[] {
  const lines = csv.trim().split(/\r?\n/);
  const header = (lines[0] ?? '').split(',').map((cell) => cell.trim().toLowerCase());
  const time = header.findIndex((name) => name === 'valid_time' || name === 'time');
  const t2m = header.indexOf('t2m');
  const d2m = header.indexOf('d2m');
  if (time < 0 || t2m < 0 || d2m < 0) throw new Error(`ERA5 surface CSV needs valid_time, t2m and d2m columns (got ${header.join(',')})`);
  return lines.slice(1).map((line) => {
    const cells = line.split(',');
    const timeIso = `${(cells[time] ?? '').trim().replace(' ', 'T')}Z`;
    const sample = { timeIso: new Date(timeIso).toISOString(), temperatureK: Number(cells[t2m]), dewpointK: Number(cells[d2m]) };
    if (!Number.isFinite(sample.temperatureK) || !Number.isFinite(sample.dewpointK)) throw new Error(`bad ERA5 surface row: ${line}`);
    return sample;
  });
}

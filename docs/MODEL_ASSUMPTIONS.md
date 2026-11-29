# Model assumptions

All models are for **comparative engineering simulation** with fictional equipment. None is
calibrated against hardware; no output is physical telemetry.

## Time
- Simulation time (ms since scenario epoch) is independent of wall clock, measured crypto time,
  orbital epoch and observation timestamps.
- Events ordered by (time, class rank, insertion sequence). Geometry/link/timing state re-evaluated
  every 1 s and at handover completion; piecewise constant between evaluations.
- GPS/GST − UTC = 18 s (valid for epochs after 2017-01-01; earlier epochs rejected).

## Orbits and frames
- Synthetic orbits: two-body Keplerian + J2 secular drift (Ω̇, ω̇, Ṁ). The synthetic constellations are
  defined Earth-fixed: RAAN is shifted by GMST(epoch) − GMST(2026-11-20T10:00Z) so the exercise geometry
  is the same for any scenario epoch.
- GP data (CelesTrak OMM): SGP4/SDP4 via satellite.js 7.2.0 (Vallado reference implementation); TEME →
  Earth-fixed with GMST. Elements more than 7 days from the epoch, outside 1 100–1 300 km, or that SGP4
  cannot propagate are excluded; a satellite whose propagation fails has no position (never a guess).
- Galileo almanac: OS SIS ICD user algorithm, A = (√29 600 km + Δ√A)², i = 56° + δi. Approximate (km-level).
- ECI→ECEF by GMST (IAU-82) only; precession/nutation/polar motion ignored.
- Default LEO: Walker 60/6/1, 1 200 km, 55° (synthetic). MEO: 6 equatorial, 8 062 km (synthetic).
- ISL: explicit in-plane neighbours only, optical, 6 000 km max, Earth+80 km grazing obstruction.

## RF link budget
- C/N0 = EIRP − FSPL − A_rain − 1.5 dB (pointing/feeder) + G/T + 228.6.
- Es/N0 = C/N0 − 10 log10(Rs). Each direction (uplink, downlink) evaluated separately at the band's
  representative frequency (Ka 20 GHz, Ku 12 GHz).
- DVB-S2 normal-frame MODCODs: all 28 rows of ETSI EN 302 307-1 V1.4.1 Table 13 (ideal Es/N0, QEF,
  AWGN) + 1 dB implementation margin; ACM selects the most spectrally efficient feasible MODCOD
  (thresholds are not monotonic in efficiency), CCM fixed. Quasi-error-free above threshold — PER/BER **not modelled**.
- Not modelled: SINR/interference, RSSI, sky-noise increase in rain, gaseous and cloud attenuation,
  scintillation, Doppler, beam patterns.

## Scintillation (ITU-R P.618-14 § 2.4.1, P.453-14)
- N_wet = 72·e/T + 3.75×10⁵·e/T² (P.453 eq. 4), e = e_s(dewpoint) with e_s from P.453 eq. 9 incl. EF_water;
  T and dewpoint = mean ERA5 2 m values over the fetched window (P.618 asks for monthly means).
- σ_ref = 3.6×10⁻³ + 10⁻⁴·N_wet; L = 2h_L/(√(sin²θ + 2.35×10⁻⁴) + sin θ), h_L = 1 000 m; D_eff = √η·D,
  η = 0.5; x = 1.22·D_eff²·f/L; g(x) per eq. 45 (0 when x ≥ 7); σ = σ_ref·f^(7/12)·g(x)/sin^1.2 θ;
  A(p) = a(p)·σ with a(p) per eq. 48. Valid 4–55 GHz, θ ≥ 5° (clamped).
- Applied as an extra loss equal to the fade exceeded **1 %** of the time (configurable), i.e. a margin.
- Antenna diameters are fictional: user terminal 0.75 m, gateways 3.7 m.

## Cloud (ITU-R P.840)
- A_cloud = L · K_l(f, 273.15 K) / sin θ (θ clamped to 5°), K_l from the double-Debye permittivity of water
  (K_l ≈ 0.36 dB/(kg/m²) at 20 GHz, 0.13 at 12 GHz). L = ERA5 total column cloud liquid water at the
  nearest 0.25° grid point, hourly value nearest in time (± 30 min). Added to rain attenuation in the link
  budget; shown separately in the inspector. Without cloud data the term is reported as unknown (0 dB).

## Rain
- γR = k·R^α with k, α from the ITU-R P.838-3 regression equations (2)/(3) and Tables 1–4 (valid
  1–1 000 GHz), checked against the recommendation's Table 5 (1–700 GHz, ≤ 0.12 %); circular
  polarisation (τ = 45°) via eqs. (4)/(5).
- Path length P.618: Ls = (hR − hs)/sin θ, θ ≥ 5°. No horizontal/vertical reduction factors; **no
  exceedance statistics** — a deterministic attenuation for one representative rate.
- Rain height 3.0 km (assumption, P.839 map not bundled).
- ERA5 `tp` (m accumulated over the hour ending at valid_time) → mean rate mm/h; representative
  rate = mean × factor (default 1.0). Not an instantaneous local rain rate.
- Default scenario rain: **synthetic** 1-minute cells (GW-A peak 55 mm/h from T+90 s, Turin peak
  50 mm/h from T+240 s, GW-B dry).

## Terrain
- Copernicus DEM heights (EGM2008) vs station heights above the geoid; spherical-Earth curvature;
  profile sampled every 250 m to 30 km; missing sample → Unknown. Not a diffraction analysis.
- GLO-30 (1″) is resampled to 6″ by block maximum (never lowers a ridge). Station heights are the DEM
  ground height at the site + a fictional 10 m mast (UT-TURIN 263 m, GW-A 268 m, GW-B 23 m).

## Antennas and handover
- Terminal 1 antenna, gateways 3. Preference: bidirectional links, then interface order (Ka before
  Ku), then — for user terminals — satellites from which a gateway is reachable (directly or over
  eligible ISLs; a gateway counts only if it already tracks that satellite or has a free antenna;
  gateways are assigned before terminals in each evaluation), then elevation. Sticky while usable; 3 dB hysteresis to return to preferred band; a
  terminal also hands over when its satellite loses every gateway path and a reachable one is visible.
- Handover/acquisition duration 150 ms (synthetic). In-flight attempts on the old link are
  interrupted and re-routed from the node where they are.

## Routing
- Satellites are regenerative switches; terminals and servers never relay.
- Cost = queueing (per directed link busy-until) + transmission (bits/capacity) + propagation.
- Fibre propagation 2×10⁸ m/s. Routing envelope 24 B (modelled, unauthenticated).

## Timing
- Reference available if enabled, node operational, its dependency condition holds, and (GNSS)
  ≥ 4 Galileo satellites observed above 10°.
- Holdover u(t) = u0 + |y0|·t + ½|D|·t²; fictional TCXO y0 = 8×10⁻⁹, D = 10⁻¹² s⁻¹. No noise terms.
- Without a recording, "observed" = eligible minus synthetic suppression (labelled simulated).
- OSNMA (`server/timing/osnma.ts`) uses real cryptography in the TESLA scheme: a SHA-256 one-way key
  chain whose root is signed with Ed25519 (stand-in for the ECDSA DSM-KROOT), one HMAC-SHA-256 tag per
  30 s subframe, the key of subframe i disclosed in subframe i+1. The receiver authenticates each disclosed
  key by hashing it back to the last authenticated key and only then checks the stored tag. A spoofer can
  relay the genuine keys but cannot know a key before disclosure, so forged data fails its tag **one
  subframe late**: the default attack (T+520 s) is detected at T+570 s. Not modelled: MACK/HKROOT layout,
  tag truncation, Merkle-tree public key, the receiver's loose time-sync requirement.
- Meaconing (`gnssSpoofing` with `method: 'meaconing'`): authentic subframes are re-broadcast with a
  growing delay, so every OSNMA tag stays valid; only the independent-clock cross-check detects it.
- Cross-check: when an independent time reference is available, the receiver flags GNSS time whose
  difference from it exceeds 3σ of the two references' combined uncertainty (3·√(30² + 100²) ≈ 313 ns,
  reached ≈ 12.5 s into a 25 ns/s drag). k = 3 is an assumption.
- Without OSNMA or a cross-check the estimated error stays nominal while the true error grows
  (UNDETECTED violations).

## Threats (threat library)
- DDoS: offered load added to every link of the target node; links whose capacity is exhausted become
  ineligible for routing (queueing → re-route or drop).
- Ransomware at a ground station / management-plane compromise: the node(s) are non-operational until
  the incident ends (no partial degradation, no recovery time model beyond the incident end).
- GNSS jamming: receivers within the radius observe no Galileo satellites.
- GNSS spoofing: true time error grows linearly at the configured rate (default 25 ns/s).
- Critical consumers: a consumer is impacted while any service it depends on is unavailable; € exposure
  is shown only when the user supplies a cost per hour (no default cost is invented).

## Kinematics
- Range rate from consecutive 1 s ranges; Doppler f_D = −f·ṙ/c on the link's carrier. Display only — no
  Doppler pre-compensation or acquisition penalty is modelled.

## Cryptography
- Session keys provisioned locally before the run (X25519 static-static, ML-KEM-768 encapsulation, or
  hybrid X25519 ‖ ML-KEM-768 concatenated → HKDF-SHA-256). Hybrid signatures are len(u16) ‖ Ed25519 ‖
  ML-DSA-65 and are valid only if both verify. The key-establishment message (real encoded size) is sent once per session through the simulated
  network before the first data message (H-numbered in the trace, excluded from service metrics); the
  keys themselves are derived locally, so data traffic does not wait for it.
- Modelled processing delays are explicit scenario parameters (classical 0.15/0.20 ms,
  PQ 0.60/0.35 ms, hybrid 0.75/0.55 ms = sum, protect/verify) captured with `npm run assess -- --benchmark`; measured times are
  displayed separately and never change outcomes.

# Implementation status (honest)

Legend: **Done** = implemented and covered by an executed test or scripted check. **Partial** = works
with stated gaps. **Blocked** = cannot be completed without something unavailable (reason given).
**Not started**.

Last verified 2026-11-29 on Windows 11, Node v26.13.1 / OpenSSL 3.5.9, with `data/` populated by
`npm run fetch-data` and `npm run fetch-basemap`. Commands run and their results: see the table at the
end. Section-by-section compliance: [SPEC_COMPLIANCE.md](SPEC_COMPLIANCE.md) (the specification file
itself is missing — see there).

## P0 vertical slice

| Item | Status | Evidence |
|---|---|---|
| One authoritative scenario state / engine | Done | `server/simulation/engine.ts`; `src/` imports no server code and computes no simulation quantity; assessment runs the same class in a worker |
| Orbital calculations | Done | Two-body + J2 (synthetic), Galileo ICD almanac (official file), SGP4 for GP data (`server/orbital/propagate.ts` dispatch); `models.test`, `realData.test`, `sgp4.test` |
| Compatible ground-to-space connectivity | Done | Geometry, mask, band, equipment state, RF budget, **real Copernicus DEM terrain** |
| Copernicus historical environmental input | Done | ERA5 hourly time series for the three sites via the CDS API (`npm run fetch-era5`); epoch 2026-11-22 = latest ERA5 day; `realData.test` › ERA5 |
| Documented environmental link degradation | Done | **Full ITU-R P.838-3 regression** (verified against Table 5, 1–700 GHz, ≤ 0.12 %) × P.618 slant path → Es/N0 → **all 28 DVB-S2 MODCODs** (EN 302 307-1 V1.4.1 Table 13) |
| Route selection and recovery | Done | Dijkstra, store-and-forward re-route, queue/fail policies |
| Real cryptographic packet protection | Done | AES-256-GCM, Ed25519, X25519, HKDF-SHA-256, ML-KEM-768, ML-DSA-65 (native); `crypto.test` |
| Step-by-step packet tracing | Done | Next event / hop / packet; 7-tab inspector; demo step 3 |
| Galileo timing dependency | Done | Official almanac + status + NAGU + **recorded TORI00ITA observations**; holdover for any cause (`engine.test`, audit probe) |
| Service-specific requirements | Done | Space Assurance Contracts: Passed / Failed / Unknown / Inconclusive |
| Comparative assessment | Done | 10 configurations incl. OSNMA, hybrid PQ, *Real LEO geometry (CelesTrak GP)* and *Synthetic heavy-rain stress test*, worker thread |
| Integrated default scenario | Done | epoch 2026-11-22T09:00Z, official datasets (incl. ERA5) loaded automatically |

## P1

| Item | Status | Notes |
|---|---|---|
| Galileo almanac ingestion | Done | Real GSC XML layout verified (statusE1B lives under `svINavSignalStatus`; the regex parser handled it) |
| Galileo status / NAGU | Done | Status page machine-transcribed; official NAGU text parser with amendments/cancellations/USABLE closure |
| Recorded receiver replay (TORI00ITA) | Done | In-house Compact RINEX 3 decoder; 2 880/2 880 epochs match an independent decompression |
| Copernicus DEM terrain | Done | GLO-30 Public COG windows (AWS Open Data), 6″ block-maximum resampling; station heights = DEM + 10 m |
| Copernicus catalogue integrity | Partial | SHA-256 check tested on a fixture; no real CDSE file fetched; not wired to a transfer service |
| TLE/OMM (SGP4) | Done (OMM) | satellite.js 7.2.0; verified against the Vallado SGP4 reference vector; OMM JSON import; TLE text files not imported (OMM is the format fetched) |
| Post-quantum profile | Done | Runtime-detected; demo shows 3 828 B protected message |
| Handover | Done | 12 handovers in the reference run |
| Worldwide geographical view | Done | **MapLibre GL JS 6.20** on offline OSM-derived Protomaps tiles, labels from bundled Noto Sans glyphs; threat overlays |
| Interactive 3-D Earth | Done | **CesiumJS 1.147**, lazy chunk, NaturalEarthII imagery bundled, no Ion token; canvas fallback without WebGL |
| Editable satellite catalogue | Done | + switch between synthetic and real GP constellation (Simulation menu) |
| Automated resilience test suites | Done | `npm run assess`, Assess mode |
| Engineering report export | Done | Markdown + printable NIS2 evidence pack (HTML) |
| Offline packaging | Done for runtime | `dist/` and `data/` are built/fetched artefacts (not committed); after that, zero external requests (demo check) |
| Regression tests | Done | 169 node:test + 8-check smoke + 20-check demo |
| Lint / format | Done | ESLint 10 + typescript-eslint 8 + react-hooks; Prettier 3; both clean |
| React Flow topology | Done | `@xyflow/react` 12.12: pan/zoom, draggable nodes (view only), animated message route, down nodes pulse red; smoke + demo |

## Market-driven features (see FEATURE_REQUIREMENTS.md)

| Item | Status | Evidence |
|---|---|---|
| Overview dashboard + guided tour | Done | landing page; demo check 0, `demo-00-overview.png` |
| Threat library (DDoS, ransomware, management-plane compromise, GNSS jamming, GNSS spoofing) | Done | `threats.test`; demo step 7b |
| OSNMA (real TESLA key chain, HMAC tags, Ed25519-signed root) + independent-clock cross-check | Done | `osnma.test` (6 tests): detection at T+570 s (one subframe late), cross-check ≈ 12.5 s |
| Critical-infrastructure consumers and € exposure (user-supplied cost) | Done | `impact` in overview; report tables |
| NIS2 Art. 21(2) evidence pack | Done | `editor.test`; demo check "NIS2 evidence pack served" |
| Hybrid classical + PQ profile | Done | `crypto.test`; demo: 3 894 B vs 3 828 B PQ-only |
| Scenario editor (gateways by map click, OSNMA, run length, downtime cost) | Done | `editor.test` |
| Robustness check (6 seeded runs, ±30 s jitter) | Done | `threats.test`; Reference 0/6, Combined 6/6 runs with all contracts met |
| Click-on-map Sentinel-2 imagery; station imagery on the overview | Done (online only) | `imagery.test` (offline parts); CDSE OData + Earth-Search COG |
| Doppler / range rate per link | Done (display) | `threats.test` › kinematics; Inspector |
| Per-dataset ablation | Done | report §"European data source contributions" |
| Production hardening (CSP and security headers, `/api/health`, graceful shutdown, Dockerfile, CI workflow) | Done | Image built with Docker 29.1.3 (WSL2), container healthy, UI smoke 8/8 against it; `npm audit`: 0 vulnerabilities (zod upgraded 3.25 → 4.6.7 for GHSA-mrhx-c7xc-m3w5) |
| Gateway-aware terminal satellite selection | Done | gateway antenna limits respected, gateways assigned before terminals; `handover.test` (5 tests) |
| Business case view (market evidence + engine-computed value of the defences) | Done | demo step 11: 58 s of substation-sync downtime avoided per incident pattern, priced with user input; `demo-10-business-case.png`, `demo-11-positioning.png` |
| Cloud attenuation (ITU-R P.840) from ERA5 cloud liquid water | Done | in-house GRIB1 decoder; 48/48 decoded 2 m temperatures match the independent ERA5 time-series CSV within 0.00024 K; `cloud.test` (5 tests); 0.09–0.67 dB on Ka links at the epoch |
| Tropospheric scintillation (ITU-R P.618-14 § 2.4.1, N_wet from P.453-14 with ERA5 t2m/d2m) | Done | equations checked against the ITU texts; `scintillation.test` (7 tests); 0.11–0.58 dB fade (1 % of time) on Ka links at the epoch; N_wet Turin 40.9, GW-A 41.8, GW-B 66.1 |
| Partial attacks (ransomware with remaining capacity, compromise of a share of terminals) | Done | `threats.test`; threat-library button *Ransomware (partial, 50 %)* |
| Docker image re-verified after these changes | Done | rebuilt in WSL2, healthy, 17 datasets, UI smoke 8/8 against the container |
| Readability layer: plain-language situation summary, traffic-outcome chart with incident timeline, delay chart, link-health gauge, design ranking with recommendation, glossary tooltips | Done | `overview.test` (2 tests); verified in the browser with ransomware + spoofing |
| World-scale scenario + Pitch mode (11 real sites, 648 real OneWeb orbits with fictional optical ISLs, scripted attack story; globe with coloured slow-motion packet replay, X-ray with real bytes, live charts, timeline) | Done | `worldScenario.test` (5 tests); verified in the browser 2026-11-29 (routes New Norcia → ESOC over ~20 satellites, 3 forged messages rejected, catalogue copies verified) |
| Copernicus catalogue carried through the network and verified at the destination | Done | `fileTransfer.test` (5 tests) |
| GNSS meaconing (authentic replay) | Done | passes OSNMA, caught only by the independent-clock cross-check; `osnma.test` |
| Offline imagery cache | Done | crops/quicklooks cache-first, searches network-first with offline fallback; `npm run cache-imagery`; `imageryCache.test` (3 tests); crop 4.5 s → 75 ms from cache |
| Key-establishment handshake traffic | Done | one handshake per session at the real size (32 B X25519, 1 088 B ML-KEM-768), routed and traced; `engine.test` |

## P2 (not started)
Advanced RF (SINR, interference, gaseous/cloud/scintillation attenuation, P.618 statistics), detailed
optical ISL, beam management, space weather, full OSNMA message layout, hardware-in-the-loop, authorised
operator telemetry, Copernicus EMS.

## Commands executed (2026-11-29, final run)

| Command | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm run typecheck:web` | exit 0 (fixed: CSS module declaration) |
| `npm run lint` | exit 0, 0 problems |
| `npm run format:check` | exit 0 |
| `npm test` | 169 tests, 169 pass, 0 skipped |
| `npm run build` | exit 0 (main 1.4 MB, Cesium chunk 4.7 MB) |
| `npx playwright install chromium` | exit 0 |
| `npm run test:ui` | 8/8 checks ok (51 s) |
| `npm run assess -- --out report.md --evidence evidence-pack.html` | exit 0 (10 configurations; only Combined meets all contracts) |
| `npm run demo:ui` | 20/20 checks ok (0 console errors, 0 external requests), screenshots `docs/screenshots/demo-*.png` |
| `npm run fetch-era5 -- --from=2026-11-21 --to=2026-11-22` | 3 sites × 48 hourly samples |
| `npm run fetch-era5-cloud -- --from=2026-11-21 --to=2026-11-22` | 3 sites × 96 GRIB messages (48 tclw + 48 2t); max tclw 0.65 / 1.13 / 0.21 kg/m² (Turin / GW-A / GW-B) |

Toolchain deviations from the original plan that remain: esbuild instead of Vite, `node:test` instead of
Vitest (both work and are tested; not replaced).

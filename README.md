<p align="center"><img src="docs/brand/minerva-logo.png" alt="MINERVA" width="260"></p>

<h3 align="center">Satellite cyber-resilience simulator — <i>test before disruption</i></h3>

![MINERVA pitch mode: a tropical storm over Kourou and a forged-message attack wave, with a Copernicus file crossing 18 satellite hops in the packet X-ray](docs/screenshots/pitch.png)

MINERVA is a **flight simulator for satellite networks under attack**. One deterministic engine
connects real orbits, real European weather, routing, Galileo timing and real cryptography, and answers
the question an operator actually has: **if a gateway is hit, it storms over a station, Galileo is
spoofed or a key is stolen — which of my services still work, and why?**

It produces the reproducible evidence that NIS2 now demands from ground-segment operators, without
touching a live network.

> **Status:** hackathon release for **CASSINI Hackathon #12, Challenge 1** (*Cybersecurity for
> space-based strategic enablers*). Working product with 169 automated tests — not yet a validated
> commercial deployment. See [Honest limits](#honest-limits).

---

## Why it matters

On **24 February 2022**, attackers entered the KA-SAT network through a VPN at a ground station in
**Turin** and wiped modems across Europe; **5,800 wind turbines in Germany lost remote control**. One
ground-segment breach cascaded into another sector, in another country.

| | |
|---|---|
| **407** | cyber operations against the space sector in 2025 (124 in 2024) |
| **≈ 123,000** | flights hit by GNSS interference over the Baltic, Jan–Apr 2025 |
| **£1.42 bn** | cost to the UK of a single day without GNSS |
| **NIS2** | ground infrastructure for space services is an *essential entity*: operators must prove resilience |

Every figure is cited in [docs/MARKET.md](docs/MARKET.md).

## What MINERVA does

```mermaid
flowchart LR
  subgraph Real European data
    A[Galileo almanac · status · NAGU]
    B[Copernicus ERA5 · DEM · CSV catalogue]
    C[CelesTrak orbits · EPN receiver]
  end
  A & B & C --> E{{One event-driven engine}}
  E --> G[Orbits & link budgets<br/>ITU-R rain · cloud · scintillation]
  E --> H[Routing · handover · queues]
  E --> I[Galileo timing · OSNMA · holdover]
  E --> J[Real AES-GCM · Ed25519 · ML-KEM · ML-DSA]
  G & H & I & J --> K[Per-service verdict<br/>Pass · Fail · Unknown]
  K --> L[Evidence pack · design comparison]
```

- **Pitch mode** — a world-scale scenario on a 3-D globe: 11 real ground stations, 648 real satellites,
  13 attacks in 10 minutes, every packet traced with its real bytes. [More below](#pitch-mode).
- **Threat library** — ransomware, DDoS, management-plane wipe (KA-SAT pattern), fibre cuts, key
  revocation, GNSS jamming, spoofing and meaconing, plus six forged-message attacks (forged signature,
  tampered ciphertext, replay, unknown sender, revoked key, restricted identity) — all *executed*, not drawn.
- **Packet tracer** — follow one message hop by hop: route, delays, cryptographic steps, real encoded bytes.
- **Assess** — the same attacks against several network designs (extra gateway, dual band, timing backup,
  OSNMA, post-quantum, combined): ranking, resilience matrix, robustness runs, per-dataset ablation, and an
  **NIS2 Art. 21(2) evidence pack**.
- **Overview** — plain-language situation summary, live charts, and the impact cascade from satellite
  services to the critical functions that depend on them.
- **Design** — place gateways on the map, switch OSNMA on, set the cost of downtime.
- **Copernicus imagery** — click anywhere on the map for the latest Sentinel-2 view (online, cached for offline use).
- **Runs fully offline** after data preparation — a requirement for defence and government users.

## Real data, with provenance

| Source | Provider | Used for |
|---|---|---|
| Galileo almanac, constellation status, NAGU notices | EUSPA · European GNSS Service Centre | Galileo geometry, satellite health, documented outages |
| EPN TORI00ITA RINEX (Turin) | EUREF Permanent Network | Recorded Galileo reception |
| CelesTrak GP (OMM) | CelesTrak | Real OneWeb orbits, propagated with SGP4 |
| ERA5 precipitation, cloud water, 2 m temperature/dewpoint | Copernicus Climate Change Service | Rain, cloud and scintillation fade (ITU-R P.838 / P.618 / P.840 / P.453) |
| Copernicus DEM GLO-30 | Copernicus | Terrain masks at ground stations |
| CSV Catalogue API + published SHA-256 | Copernicus Data Space Ecosystem | A real file carried through the network and verified byte for byte |

Each dataset records its URL, retrieval date, epoch, units, consuming model and limitations
([docs/DATA_PROVENANCE.md](docs/DATA_PROVENANCE.md)). Missing data is reported as **Unknown**, never as a pass.

## Quick start

Requirements: **Node.js ≥ 24.7** with OpenSSL ≥ 3.5 (native ML-KEM-768 / ML-DSA-65; verified on 26.13.1).
No database, no cloud account, no Cesium ion token.

```bash
npm install
npm run fetch-data       # Galileo (GSC), EPN, CelesTrak, Copernicus DEM → data/   (~1 min)
npm run fetch-catalogue  # Copernicus CSV catalogue + published SHA-256 (no account needed)
npm run fetch-basemap    # offline map tiles → data/basemap                       (~2 min, 80 MB)
npm run build            # interface + CesiumJS assets → dist/
npm start                # http://127.0.0.1:5170
```

**Copernicus ERA5** needs a free CDS account: put `key: <token>` in `~/.cdsapirc`, accept the dataset
licence on the CDS website, then

```bash
npm run fetch-era5         -- --from=2026-11-21 --to=2026-11-22            # rain (Turin sites)
npm run fetch-era5-cloud   -- --from=2026-11-21 --to=2026-11-22            # cloud liquid water
npm run fetch-era5-surface -- --from=2026-11-21 --to=2026-11-22            # temperature + dewpoint
npm run fetch-era5         -- --world --from=2026-11-21 --to=2026-11-22    # the world stations
npm run fetch-era5-surface -- --world --from=2026-11-21 --to=2026-11-22
```

Without `data/`, everything still runs on clearly labelled synthetic inputs.

**Docker:** `docker build -t minerva .` then `docker run -p 5170:5170 -v "$PWD/data:/app/data:ro" minerva`
(health: `GET /api/health`). Pushing a `v*` tag runs `.github/workflows/release.yml`, which smoke-tests the
image and publishes it to `ghcr.io/<owner>/minerva`.

## Pitch mode

Open **Pitch** (or pick *World* in the scenario selector) and press **▶ Play the pitch**.

- **The world:** 11 real ground-segment sites on four continents — ESA ESTRACK stations (Kiruna, Redu,
  Cebreros, Santa Maria, Kourou, Malargüe, New Norcia), ESOC, DLR GSOC, Telespazio Fucino and KSAT SvalSat —
  648 OneWeb satellites from CelesTrak and the real Galileo constellation, with real Copernicus weather at
  every station.
- **The story:** 13 acts in 10 simulated minutes — four forged-message waves, a tropical storm over Kourou,
  ransomware at Redu, a fibre cut, a key revocation, forged Galileo signals (caught by OSNMA), a terminal wipe,
  a DDoS flood, GNSS jamming and a meaconing replay that OSNMA cannot see.
- **On screen:**
  - every act explained as **Attack → Detected → Response → Impact**, computed live;
  - routes coloured by service, rain rings and fade on the globe, links coloured by signal margin;
  - a **packet X-ray** with each hop, the cryptographic steps and the real encoded bytes;
  - a **Data & APIs** tab showing which source drives which calculation at that instant;
  - live charts, a clickable timeline, and intro and finale cards.

  A real crossing of the network takes tens of milliseconds, so packets are replayed in slow motion along
  their exact hops; the factor is shown.

The act-by-act pitch walkthrough is in [docs/DEMO.md](docs/DEMO.md); regenerate the screenshot above with `npm run pitch-screenshot` while the server runs.

## How it is built

```
server/                      Node.js — the only place anything is computed
  simulation/engine.ts       the single authoritative, event-driven SimulationEngine
  simulation/fileTransfer.ts chunked transfer + destination verification of real files
  orbital/                   SGP4, Galileo almanac and Kepler propagation, frames
  satellite-links/           link budget, DVB-S2 MODCOD / ACM
  environment/               ITU-R rain, cloud, scintillation; ERA5 / GRIB1 readers
  network/                   link evaluation, routing, handover
  timing/                    Galileo reception, holdover, OSNMA (TESLA)
  cryptography/              AES-256-GCM, Ed25519, X25519, HKDF, ML-KEM-768, ML-DSA-65; message format
  assurance/                 service contracts, overview, impact on critical functions
  assessments/               configuration runner, robustness, report, NIS2 evidence pack
  scenarios/                 Turin and world scenarios, scenario editor
  data/                      dataset loaders with provenance
  http/server.ts             REST + server-sent events
shared/                      domain types and zod schemas shared by server and interface
src/                         React interface — renders engine snapshots, never simulates
  views/                     topology (React Flow), world map (MapLibre), globe (CesiumJS), pitch
  panels/                    overview, inspector, assess, business case, pitch overlays (panels/pitch/)
scripts/                     data fetchers, build, assessment CLI
tests/                       169 node:test tests incl. real-data tests; Playwright UI tests in tests/ui/
```

The interface never computes simulation state: every view (topology, map, globe, pitch, assessment) is a
projection of the same engine snapshot. Strict TypeScript throughout (`strict`,
`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, …). Details:
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Testing

```bash
npm test               # 169 unit and acceptance tests, including tests on real official data
npm run typecheck      # server, shared and tests
npm run typecheck:web  # interface
npm run lint           # ESLint (typescript-eslint, react-hooks)
npm run format:check   # Prettier
npm run test:ui        # Playwright smoke test (MINERVA_URL=… to test a running instance)
npm run demo:ui        # the five-minute demo, automated, with screenshots
npm run assess -- --out report.md --evidence evidence-pack.html   # headless assessment
```

Reference checks include the published SGP4 verification vector (< 1 mm), ITU-R P.838-3 Table 5
(≤ 0.12 %), DVB-S2 EN 302 307-1 Table 13, and a GRIB decoder cross-checked against an independent ERA5
product (48/48 values within 0.00024 K).

## Market

Space cybersecurity is a USD 4.5–5.7 bn market growing 9–12 % a year; IRIS² alone is a €10.6 bn programme,
and the EU wants critical infrastructure on post-quantum cryptography by 2030. First customers:
NIS2-scope ground-segment operators, satcom integrators in the IRIS² / GOVSATCOM supply chain, and energy
and telecom operators that depend on Galileo timing. Model: paid pilot on the customer's architecture →
annual on-premise licence → recurring compliance evidence packs. No customers or revenue yet: the
validation plan is in [docs/VALIDATION_KIT.md](docs/VALIDATION_KIT.md).

## Documentation

| Document | Content |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Modules, authoritative state, event model |
| [docs/MODEL_ASSUMPTIONS.md](docs/MODEL_ASSUMPTIONS.md) | Every physical, timing and security model and its assumptions |
| [docs/DATA_PROVENANCE.md](docs/DATA_PROVENANCE.md) | Dataset table, world-site coordinates and sources |
| [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) | Message format, security checks, trust limits |
| [docs/METRICS.md](docs/METRICS.md) | Metric and requirement definitions |
| [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md) | Honest gaps and blockers |
| [docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md) | Feature-by-feature status and commands executed |
| [docs/MINERVA_SPEC.md](docs/MINERVA_SPEC.md) | Product and release acceptance specification |
| [docs/MINERVA_SPEC_REVIEW.md](docs/MINERVA_SPEC_REVIEW.md) | Requirement-by-requirement review and remediation log |
| [docs/DEMO.md](docs/DEMO.md) | Pitch walkthrough and five-minute demonstration |
| [docs/brand/README.md](docs/brand/README.md) | Logo files and colour palette |
| [docs/MARKET.md](docs/MARKET.md) | Market case: evidence, regulation, sizing, customers (all cited) |
| [docs/COMMERCIAL.md](docs/COMMERCIAL.md) | Comparison with STK, ns-3, OMNeT++, Keysight, Spirent and ESA work |
| [docs/VALIDATION_KIT.md](docs/VALIDATION_KIT.md) | Customer validation: hypotheses, outreach, interview script |
| [scripts/prepare-data.md](scripts/prepare-data.md) | How to obtain the official datasets |

## Honest limits

- The **network built on the real sites and orbits is modelled**: the roles of the sites, all equipment
  parameters, the fibre, the optical inter-satellite links on OneWeb's real orbits, the services and the
  attack story. OneWeb satellites have no inter-satellite links in reality.
- The **Kourou storm** is a scripted stress-test cell added on top of the real ERA5 data.
- RF figures are modelled estimates, not measurements; physical calibration needs a design partner.
- The spec review in [docs/MINERVA_SPEC_REVIEW.md](docs/MINERVA_SPEC_REVIEW.md) lists what is still open
  (for example independent skyplot and terrain reference tests).

IRIS²-inspired; not affiliated with or representative of IRIS², ESA, EUSPA, DLR, Telespazio, KSAT,
OneWeb or the European Commission. Contains modified Copernicus data and Copernicus Climate Change Service
information.

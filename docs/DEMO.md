# Five-minute demonstration

Prepare once: `npm install`, `npm run fetch-data`, `npm run fetch-era5 -- --from=2026-11-21 --to=2026-11-22`, `npm run fetch-era5-cloud -- --from=2026-11-21 --to=2026-11-22`
(CDS account), `npm run fetch-basemap`, `npm run build`.
Start: `npm start`, open http://127.0.0.1:5170. Reset at any time with **⟲ Reset**.
The whole script is automated (with checks and screenshots) by `npm run demo:ui`; figures below are
from that run on 2026-11-29 (scenario epoch 2026-11-22T09:00Z; 20/20 checks, 0 console errors, 0 external
requests).

**Pitch (3 minutes, world scale).** Open **Pitch** → *Load the world scenario* → **▶ Play the pitch** (6×). Click
any act on the timeline to jump to it; the camera flies to the site of each act. Acts: T+60 forged-message wave ·
T+65 tropical storm over Kourou (rain fade ≈ −28 dB, adaptive coding down to 8PSK) · T+120 ransomware at Redu ·
T+150 fibre cut · T+170 replay/revoked-key wave · T+210 SvalSat key revoked · T+270 forged Galileo signals (OSNMA
detects) · T+330 six-attack wave on launch telemetry · T+420 terminal wipe · T+440 DDoS · T+465 tampered catalogue
chunk · T+480 GNSS jamming · T+545 meaconing (undetected). The finale card summarises the run and links to Assess.
Earlier version of this script:
T+0–120 s nominal: follow *Deep-space station telemetry* — New Norcia → ~20 satellites → a European gateway →
ESOC, replayed in slow motion with its real bytes. T+120–260 s: ransomware at Redu and a fibre cut at Cebreros —
traffic re-routes through Fucino/Kiruna (delay chart). T+270–390 s: forged Galileo signals at Fucino — OSNMA
rejects them (timing chart, caption). T+330–340 s: tampered, replayed and rogue launch telemetry — rejected
(red, "attacks blocked"). T+420–540 s: Malargüe terminal wiped, DDoS on Kiruna — *Station commands* fails its
contract. Copernicus catalogue copies keep arriving intact ("Copernicus files verified").

0. **Overview (landing page)** — contract verdicts, RX-TURIN timing chart, availability strips, the impact
   cascade (satellite services → wind-farm control, substation sync, emergency mapping) and Sentinel-2 views
   of each ground station (online). The *Start here* tour runs the steps below with one click each.
   Press **Simulate** to open the engineering workspace. `demo-00-overview.png`

1. **Environment (0:00)** — *Orbital View* (CesiumJS, offline): synthetic LEO/MEO network and the
   **official Galileo almanac** constellation (purple). *Data sources*: 17 Imported (GSC almanac, status,
   NAGU, EPN TORI00ITA, CelesTrak GP, Copernicus DEM ×3, Copernicus ERA5 rain ×3, ERA5 cloud water ×3, ERA5 surface ×3); only the CDSE catalogue is
   Missing. `demo-01-orbital.png`, `demo-01-data-sources.png`
2. **Connectivity (0:30)** — *Topology*: serving links (solid) vs eligible-not-assigned (dashed). Click the
   UT-TURIN Ka link: range, elevation, FSPL, Es/N0, MODCOD (full DVB-S2 table), capacity per direction.
   `demo-02-topology.png`
3. **Transmit (1:00)** — **Next packet**, click the first trace row, **Next hop** repeatedly; Inspector →
   *Bytes*: the real `MNRV` protected message (583 B; AES-256-GCM ciphertext, Ed25519 signature).
   `demo-03-packet-bytes.png`
4. **Real weather (1:45)** — max speed, **Run** to ~T+150 s. *Environment* log: **ERA5** rain of 1.0–1.2
   mm/h at Turin and GW-A, dry at GW-B → 0.3–1.5 dB of Ka attenuation and small MODCOD steps, no link
   loss. *World Map* (MapLibre on OSM-derived tiles). `demo-04-world-map-rain.png`
5. **Recovery (2:15)** — the *Communication* log shows handovers (10 in the run). Heavy rain is not
   present in the real data; show it later in the *Synthetic heavy-rain stress test* configuration.
6. **Galileo timing (2:45)** — *Timing* log: at T+300 s the synthetic receiver degradation removes all 10
   observed satellites (observations are **recorded** TORI00ITA data; E09 is excluded by NAGU 2026048) →
   holdover; uncertainty 997 ns at T+420 s; from T+421 s the sync service is blocked
   (`Service not eligible`). `demo-06-timing-holdover.png`
7. **Cybersecurity (3:15)** — run past T+450 s, *Security* log: six fixtures rejected (tampered
   ciphertext, replay, unregistered endpoint, invalid signature, revoked credentials, restricted identity).
   `demo-07-security.png`
7b. **Threat library (3:30)** — *Incidents* → **Management-plane compromise · all terminals** (KA-SAT
   pattern), Run ~20 s, then *Overview*: terminals down, services and critical functions red. Other
   buttons: DDoS flood / ransomware per gateway, GNSS jamming 150 km around Turin, GNSS spoofing and meaconing (with
   OSNMA off the receiver believes it is fine while the true error grows). `demo-07b-threat-overview.png`
8. **Post-quantum (3:45)** — Simulation → *Post-quantum profile (reset)*; Next packet → protected message
   3 828 B vs 583 B classical (ML-DSA-65 signature 3 309 B). *Hybrid classical + PQ profile (reset)*:
   3 894 B (Ed25519 + ML-DSA-65, both must verify). `demo-08-post-quantum.png`
9. **Assessment (4:15)** — *Assess* → **Run resilience test suite** (10 configurations): Reference, Single
   gateway, Ku fallback, Timing backup, OSNMA receiver, PQ, Hybrid, Combined (the only one with all
   contracts Passed), **Synthetic heavy-rain stress test**
   (labelled synthetic: control, sync and EO services fail) and **Real LEO geometry (CelesTrak GP)** —
   648 real OneWeb orbits via SGP4 with a fictional payload and no ISLs: telemetry (99.9 % on time) and
   control pass because the terminal picks satellites a gateway also sees; sync and EO fail. The *OSNMA*
   configuration detects the spoofing 50 s late (TESLA key disclosure; 12 undetected samples above
   1 000 ns), the *Timing backup* configuration within ≈ 13 s by cross-check (true error ≤ 355 ns). `demo-09-assessment.png`
   The resilience matrix colours every requirement × configuration; **Run robustness check** repeats
   Reference and Combined with 6 seeds and ±30 s incident jitter (Reference 0/6, Combined 6/6 runs with
   all contracts met).
10. **Report (4:45)** — **Export engineering report (.md)** and **Open NIS2 evidence pack ↗** (printable,
   mapped to NIS2 Art. 21(2)(a–j)).
11. **Business case (5:00)** — *Business case*: regulatory drivers; the engine's downtime per critical
    function, Reference vs Combined (substation sync 59 s → 1 s in the exercise); enter a € per hour and
    incidents per year to price it (MINERVA supplies no costs); customer questions with one-click demos;
    capability matrix vs STK, ns-3, OMNeT++, Keysight, Spirent (cited sources); market, business model,
    validation plan. `demo-10-business-case.png`, `demo-11-positioning.png`

Optional: *Design* → click the map to place a gateway, toggle OSNMA, set a downtime cost per critical
function and watch the € exposure on the Overview. *World Map* → enable imagery and click anywhere for the
latest Sentinel-2 scene.

Optional: Simulation → *Real LEO geometry — CelesTrak GP / SGP4 (reset)* to explore that configuration
interactively on the map and globe.

# Known limitations

## Data
- **ERA5 lags real time by ~6 days**, so the scenario epoch is 2026-11-22 (latest ERA5 day when fetched),
  not the retrieval date. The real rain at the epoch is light (≈ 1 mm/h); heavy-rain behaviour is only
  shown by the labelled *Synthetic heavy-rain stress test* configuration. ERA5 is hourly, nearest 0.25°
  grid point, mean rate over the hour — not an instantaneous local rain rate.
- **CDSE catalogue integrity**: the catalogue file (68 kB) is carried in two 64 KiB chunks; there is no retransmission of a lost chunk — an incomplete transfer is reported as such. The digest proves the file is the published one, not that the listed products are correct.
- **Communication payloads are fictional.** In the *Real LEO geometry* configuration only the OneWeb
  orbits are real (CelesTrak GP); EIRP, G/T, symbol rates are the MINERVA template and no ISLs are assumed.
  The default communication constellation remains synthetic (Walker 60/6/1 LEO + 6 MEO).
- **CelesTrak serves current elements only.** The element sets (2026-11-26…28) are 4–6 days after the
  epoch and are propagated backwards with SGP4 (km-level error); a much older epoch would need historical
  GP data (e.g. Space-Track), which is not fetched.
- **GSC status is a snapshot** at retrieval; it is applied only within ±7 days, combined with NAGU
  windows. Historical status between notices is not reconstructed beyond that.
- **TORI00ITA** is a geodetic reference receiver used as a stand-in for the fictional timing receiver
  site; only which Galileo satellites were tracked is used (no C/N0, no observables).
- **DEM** windows are resampled 1″ → 6″ by block maximum (conservative for obstruction); whole missing
  tiles would yield Unknown (none are missing for the three sites).
- **Sentinel-2 imagery** (map click, overview station cards) needs internet the first time a place is
  viewed; afterwards it is served from `data/imagery-cache` (pre-load with `npm run cache-imagery`). Places
  never viewed online cannot be shown offline. Scenes whose COG is not yet public show only the quicklook.

## Models
- **Rain:** deterministic P.838-3 × P.618 slant path for one representative rate; no P.618 reduction
  factors or exceedance statistics; rain height 3 km assumed (P.839 map not bundled).
- **Link state is constant between 1 s evaluations.** A hop whose link is inactive at arrival is
  interrupted and re-routed; a link that drops and recovers within the same second is not seen.
- **Outcome sensitivity:** results are sensitive to small geometry changes near the 15° elevation mask
  (moving station heights by tens of metres to match the DEM changed reference telemetry delivery from
  2 692 to 2 993 of 2 995 messages). The robustness check (6 seeded runs, ±30 s incident jitter) shows the
  spread for Reference and Combined only; it is not a full Monte-Carlo study.
- **Timing:** holdover is modelled even when the receiver's own site is unpowered (the receiver is
  assumed to keep running on backup power); oscillator parameters are fictional; no noise terms.
- **Gateway reachability** respects each gateway's antenna count but not the capacity left on the
  gateway's backhaul.
- **Handshakes** load the network at their real size, but keys are still derived locally, so data traffic
  does not wait for the handshake and a lost handshake does not block the session. One message per
  session (initiator → responder); no rekeying.
- **Compromised-but-trusted endpoints** pass all checks (see THREAT_MODEL.md).
- **OSNMA is simplified**: real TESLA key-chain and HMAC verification, but one tag per subframe over
  synthetic navigation data, no MACK layout or tag truncation. Meaconing (replay of authentic data) is
  modelled as a time drag that keeps valid tags; real receivers also apply a loose time-sync check, which is
  not modelled. HAS, SAS, PRS are not implemented. OSNMA/HAS NAGUs are imported but do not change Open Service eligibility.
- **Threats are simple models**: ransomware either takes a station down or leaves a fixed share of its
  capacity; a compromise wipes all or a seeded share of the listed terminals; DDoS adds a fixed offered
  load. No adaptive attacker, no recovery-time distribution.
- **Doppler** is displayed only; it does not affect acquisition or link budget.
- **Atmosphere:** rain (P.838/P.618), cloud (P.840, ERA5 cloud water) and scintillation (P.618 § 2.4.1,
  fade exceeded 1 % of the time applied as a margin; N_wet from the mean of two ERA5 days instead of a
  monthly mean; antenna diameters fictional). No gaseous absorption (P.676) and no rain-induced
  sky-noise increase.

## World-scale scenario (Pitch mode)
- The interface no longer tags names with "(fictional)" (project owner's decision for the pitch, 2026-11-29). The
  distinction remains in the scenario descriptions, this document, `docs/DATA_PROVENANCE.md` and the data panel.
- The Kourou storm (T+40–110 s, up to 95 mm/h) is a scripted stress-test cell added on top of the real ERA5
  series; the Kourou precipitation series is therefore labelled Synthetic.
- Site locations and orbits are real; the network is fictional. OneWeb satellites have no inter-satellite links in
  reality; the optical ISL mesh (2 in-plane + nearest adjacent-plane neighbour, chosen once at the epoch) is a
  fictional payload on real orbits.
- CelesTrak GP element sets are dated 2026-11-26…28 and propagated back to the 2026-11-22 epoch (≤ 7 days).
- No Copernicus DEM is fetched for the world sites: terrain evidence there is Unknown. ERA5 weather applies only
  to sites fetched with `--world`.
- The Fucino timing receiver uses simulated (not recorded) Galileo observations; TORI00ITA is a Turin recording.
- Packets are displayed in slow motion (factor shown); the globe receives at most 1–5 snapshots/s, so satellites
  move in steps of a few kilometres between snapshots.

## Interface
- Basemap covers z0–5 worldwide, z6–7 Europe, z8 north-west Italy/Sardinia only; beyond that MapLibre
  over-zooms. Labels use the bundled Noto Sans glyphs (Latin, Greek, Cyrillic; other scripts are not rendered).
- CesiumJS uses NaturalEarthII imagery (not OSM) and the WGS84 ellipsoid (no terrain).
- `dist/` (≈ 42 MB with Cesium assets) and `data/` (≈ 97 MB) must be built/fetched; they are not committed.
- Dragged topology node positions are kept for the browser session only (not saved to the scenario).

## Deployment
- The CSP allows `'unsafe-eval'` for scripts because CesiumJS needs it; everything else is `'self'`.
- The Docker image was verified on Linux/amd64 (WSL2) only; it is not published to a registry.
- No authentication: the server binds to 127.0.0.1 by default; `MINERVA_HOST` exposes it — only do that on a
  trusted network.

## Process
- **`docs/MINERVA_SPEC.md` does not exist** in this repository; the compliance audit could not be done
  section by section (see SPEC_COMPLIANCE.md).

# Specification compliance audit

> **Superseded (2026-11-29):** the authoritative specification is now in [MINERVA_SPEC.md](MINERVA_SPEC.md) and its
> requirement-by-requirement review of commit 6f446c3 is [MINERVA_SPEC_REVIEW.md](MINERVA_SPEC_REVIEW.md). This
> document is kept as the earlier audit made without the specification.

## Blocker: the specification file is missing

`docs/MINERVA_SPEC.md` — named as the authoritative specification (sections 1–78) — **is not present**
in `D:\minweb`, in the `minerva.tgz` archive in that folder, or in the other locations searched on the
build machine (`D:\minerwebb`, `D:\minerwebb.zip`, `D:\projects`, Documents, Downloads, Desktop). A
section-by-section audit of §1–78 therefore **cannot be performed**, and no requirement text has been
invented for sections whose content is unknown.

What this document does instead:

1. Audits the sections whose subject is known from the audit brief (§6, §9, §12, §18, §24, §33, §36–38,
   §42–43, §44, §46, §57, §69, §77) — the section numbers are taken from that brief; the wording of each
   requirement below is the brief's paraphrase, not spec text.
2. Audits the P0/P1 requirement list the original (offline) build recorded in IMPLEMENTATION_STATUS.md,
   marked "section unknown".

Every claim below was checked by running code on 2026-11-28 (Node v26.13.1, `data/` populated), not by
reading the earlier documentation. The project owner decided on 2026-11-28 not to supply the spec and to
skip the full §1–78 audit; this document is therefore the final audit for this build, limited to the
requirements listed below.

Status legend: Done / Partial / Missing / Blocked.

## Sections named in the audit brief

| § | Requirement (as paraphrased in the brief) | Status | Evidence | Gap |
|---|---|---|---|---|
| 6 | Competitive positioning researched (STK, ns-3, OMNeT++, Keysight, Spirent, ESA PRONTO, satellite-network digital twins) | Done | `docs/COMMERCIAL.md`, every finding linked to a public source | Desk research only; no hands-on comparison. ESA PRONTO turned out to be a GNSS-assistance-over-5G-NTN simulator, not a digital twin |
| 9, 18, 44, 57 | No decorative or fabricated data/telemetry | Partial → fixed where found | Audit: `grep Math.random/Date.now` in `server/ src/ shared/` → only SSE throttling in `server/http/server.ts`; `src/` imports no server module. **Found and fixed:** navigation satellites without a position were placed at Earth's centre `[0,0,0]` (engine.ts) — now excluded; SGP4 failures exclude the satellite instead of guessing. `realData.test` uses verbatim official files | Default weather and communication payloads remain *Synthetic* and are labelled; the Turin timing receiver is a fictional node fed by a real geodetic station's observations |
| 12 | One authoritative engine | Done | `SimulationEngine` is the only module computing geometry/links/routes/timing; Topology, MapLibre map, Cesium globe and Assess render snapshots/`/api/orbit` only (`src/` has no propagation; packet marker is interpolated between engine hop endpoints for display); assessment runs the same class in a worker. Tests: `engine.test` › authoritative state, determinism | — |
| 24, 46 | Missing evidence → Unknown, never assumed | Done | `models.test` › missing terrain is unknown; `models.test` › unknown evidence propagates; `engine.test` › failed requirements fail, missing evidence is unknown; with `data/` empty the report shows terrain/status requirements *Unknown*; with real data they become *Passed* (report.md) | ERA5 absence is not an "evidence" requirement: the synthetic rain is used and labelled instead |
| 33 | Timing holdover regardless of cause | Done | Audit probe (4 causes: reference loss, receiver degradation, site power loss, terminal outage) → holdover at T+40 s with 270.5 ns, relock after recovery; `engine.test` › holdover on reference loss / degradation / site power loss | Receiver on an unpowered site is assumed to keep running (holdover rather than "no output") — documented |
| 36–38 | Genuine cryptography | Done | Node `crypto` primitives (AES-256-GCM, Ed25519, X25519, HKDF, ML-KEM-768, ML-DSA-65); `crypto.test`: round trips, tag rejection, tampered ciphertext, invalid signature, replay, unknown/revoked/restricted identity (classical and PQ); `engine.test` › relays never receive plaintext; demo: Bytes tab shows real `MNRV` bytes, PQ message 3 828 B | Format is not a reviewed deployment protocol; keys provisioned locally |
| 42–43 | Packet lifecycle and step-by-step tracing | Done | Trace kinds created → identity → service → session → sign/encrypt → serialize → route → hop transmit/receive → interrupt/reroute → destination verification → accepted/rejected/dropped; `engine.test` › exact link ids, transmission delay; demo step 3 | A hop whose link is no longer active at arrival is interrupted and re-routed from the sending node (`threats.test` › mid-hop). |
| 69 | Mandatory acceptance tests | **Blocked** | The list of mandatory tests is in the missing spec. Executed instead: 169 unit/acceptance tests, 8 UI smoke checks, 20 demo checks (all pass) | Cannot map tests to the spec's list |
| 77 | Definition of done | **Blocked** | Spec text unavailable | — |

## Requirements from the original P0/P1 list (section numbers unknown)

| Requirement | Status | Evidence | Gap |
|---|---|---|---|
| Orbital propagation appropriate to each data type | Done | `server/orbital/propagate.ts`; almanac → ICD algorithm, GP → SGP4 (Vallado vector < 1 mm; OMM path < 10 m), synthetic → Kepler+J2 | Frame: GMST rotation only |
| Galileo almanac import | Done | real GSC XML (2026-11-27 fixture; 2026-11-17 issue in use), 28 SV, `realData.test` | — |
| Galileo constellation status + NAGU | Done | 32-row table, 71 NAGU texts; unhealthy at epoch E01/E09/E14/E18/E22 (`realData.test`) | — |
| Recorded receiver observations | Done | TORI00ITA CRX (day 326 in use, day 331 fixture), 2 880 epochs; engine reports `observationSource: recorded` (`realData.test`) | Observables unused |
| Copernicus ERA5 precipitation | Done | CDS API import for 3 sites; `realData.test` › ERA5 and engine on real data | Real rain at the epoch is light; ERA5 lag forces an epoch ~6 days in the past |
| Copernicus DEM terrain | Done | 3 sites, 0 unknown azimuths (`realData.test`) | Resampled 6″ |
| Copernicus catalogue integrity | Partial | fixture test | real file not fetched; no transfer service |
| P.838-3 rain model | Done | regression vs official Table 5 ≤ 0.12 % (`models.test`) | P.618 statistics not implemented |
| DVB-S2 MODCOD | Done | 28 rows of EN 302 307-1 V1.4.1 Table 13; fixed wrong 16APSK 5/6 efficiency; ACM non-monotonic selection test | PER not modelled (QEF) |
| TLE/OMM via SGP4 | Done | `sgp4.test`, *Real LEO geometry* configuration (648 satellites) | TLE text not imported (OMM is); payloads fictional |
| Worldwide map with OSM-derived basemap | Done | MapLibre + Protomaps tiles with offline Noto Sans glyphs (labels); demo: 0 external requests | — |
| Interactive 3-D Earth (CesiumJS, offline) | Done | lazy chunk, NaturalEarthII, no Ion token (screenshot `demo-01-orbital.png`) | No terrain |
| Topology editor | Done (React Flow) | smoke test, demo step 2 | — |
| Comparative assessment + report | Done | 8 configurations, report export (demo) | — |
| Offline operation | Done (after fetch/build) | demo check: no requests outside localhost | `data/`, `dist/` must be prepared |
| Lint/format | Done | `npm run lint`, `npm run format:check` clean | — |

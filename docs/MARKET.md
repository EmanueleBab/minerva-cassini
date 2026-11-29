# MINERVA — market case (researched 2026-11-28/29)

Every figure below is cited. Market-research numbers disagree with each other and are shown as ranges.
Anything not backed by a source is labelled **hypothesis** and is part of the validation plan, not a claim.

## 1. Why now — the problem is real, recent and regulated

| Evidence | What it shows | Source |
|---|---|---|
| **Viasat KA-SAT attack, 24 Feb 2022** — attackers entered through a VPN at a ground management centre **in Turin**, wiped tens of thousands of user modems across Europe; ~5 800 Enercon wind turbines in Germany lost remote monitoring/control | A ground-segment cyber incident cascaded into a critical-infrastructure sector in another country. Exactly the cross-layer dependency MINERVA models (MINERVA's default scenario is centred on Turin) | [Viasat incident overview](https://www.viasat.com/perspectives/corporate/2022/ka-sat-network-cyber-attack-overview/), [CCDCOE cyber law wiki](https://cyberlaw.ccdcoe.org/wiki/Viasat_KA-SAT_attack_(2022)) |
| **407 cyber operations against the space sector in 2025** (183+ organisations, 139 threat actors; up from 124 in 2024); all observed impacts on ground IT, ground stations and user terminals | Attack volume is rising fast and concentrates on the ground and user segments | ETH Zurich CSS, reported by [Via Satellite](https://www.satellitetoday.com/cybersecurity/2026/10/14/space-sector-faced-more-than-one-cyberattack-per-day-in-2025/) and [WEF](https://www.weforum.org/stories/cybersecurity/space-cybersecurity-why-there-is-a-hidden-threat-to-satellites-and-global-infrastructure/) |
| **~123 000 flights affected by GNSS interference in the Baltic region, Jan–Apr 2025** (365 airlines), per Baltic states' submission to ICAO | GNSS-dependent services face persistent, state-level interference | [GPS World](https://www.gpsworld.com/123000-flights-disrupted-by-gnss-jamming/), [EASA](https://www.easa.europa.eu/en/domains/air-operations/global-navigation-satellite-system-outages-and-alterations) |
| **£1.42 bn cost of a 24-hour GNSS outage to the UK** (£7.64 bn for 7 days) | Timing/PNT loss has a quantified macro-economic cost | [UK Government / London Economics 2023](https://www.gov.uk/government/publications/report-the-economic-impact-on-the-uk-of-a-disruption-to-gnss) |
| GNSS timing underpins power grids (sub-µs at substations), telecom and finance; a GPS receiver glitch once desynchronised grids and markets | MINERVA's Galileo-timing → holdover → service-eligibility chain is a real operational dependency | [EUSPA — Time as a service with Galileo](https://www.euspa.europa.eu/newsroom-events/news-archive/time-service-galileo) |
| **ENISA Space Threat Landscape 2025** recommends encryption, zero trust and stricter access control across a seven-phase satellite lifecycle | Official threat model aligned with MINERVA's MNRV message protection and Zero-Trust checks | [ENISA](https://www.enisa.europa.eu/publications/enisa-space-threat-landscape-2025) |

### Regulation turns "nice to have" into an obligation

| Driver | Obligation | Source |
|---|---|---|
| **NIS2** (in force) | Operators of ground-based infrastructure supporting space-based services are **essential entities** (Annex I, space sector): risk management, incident handling, supply-chain security, ex-ante supervision | [ENISA NIS2 sectors](https://enisa.europa.eu/topics/cybersecurity-education/awareness-campaigns/network-and-information-systems-directive-2-nis2/files/enisa_nis2_infogr03_sectors.pdf), [Fieldfisher](https://fieldfisher.com/en/insights/preparing-for-nis2-new-cybersecurity-rules-for-the-eu-space-sector-and-supplies-to-the-eu-space-sector) |
| **EU Space Act** (proposed June 2025, in negotiation) | Cyber risk assessment across all segments and the mission lifecycle, supply-chain risk management, minimum encryption and incident-detection standards; applies to non-EU operators serving the EU; impact assessment estimates 3–10 % cost increases | [Skadden](https://www.skadden.com/insights/publications/2025/07/the-eus-new-cybersecurity-law-for-the-space-sector), [White & Case](https://www.whitecase.com/insight-our-thinking/regulating-space-closer-look-proposed-eu-space-act), [Cooley](https://www.cooley.com/news/insight/2025/2025-07-24-the-proposed-eu-space-act-10-key-implications-us-and-non-eu-satellite-operators-should-know), [Hogan Lovells](https://www.hoganlovells.com/en/publications/the-eu-space-act-proposal-in-the-legislative-process-cybersecurity-market-access-and-implications) |
| **EU PQC roadmap** (June 2025) | Start migrating by end 2026; critical infrastructure on post-quantum cryptography **by end 2030** (coordinated roadmap, not binding law) | [European Commission](https://digital-strategy.ec.europa.eu/en/news/eu-reinforces-its-cybersecurity-post-quantum-cryptography) |
| **IRIS²** | €10.6 bn, 12-year concession (SES, Eutelsat, Hispasat — SpaceRISE), 290+ satellites, governmental services targeted for 2030 | [ESA](https://www.esa.int/Newsroom/Press_Releases/ESA_to_support_the_development_of_EU_s_secure_communication_satellites_system), [European Commission](https://defence-industry-space.ec.europa.eu/iris2-european-commission-awards-concession-contract-spacerise-consortium-2024-10-31_en) |

**What MINERVA answers in that context:** "If gateway X goes down / it rains on site Y / Galileo is
jammed at Z / a credential is revoked / we switch to ML-DSA — which of *my* services still meet their
requirements, and where is the hidden common cause?" — as reproducible evidence for a risk assessment.

## 2. Market size (ranges, top-down)

| Segment | 2024–2025 size | Growth | Source |
|---|---|---|---|
| Space cybersecurity (global) | USD 4.5–5.7 bn | 9–12 % CAGR → ~USD 7–10 bn by 2029–2031 | [MarketsandMarkets](https://www.marketsandmarkets.com/Market-Reports/space-cybersecurity-market-175849133.html), [GMI](https://www.gminsights.com/industry-analysis/space-cybersecurity-market), [Strategic Market Research](https://strategicmarketresearch.com/market-report/space-cybersecurity-market) |
| Satellite simulators (global) | USD 0.84–1.17 bn | 7–13 % CAGR | [Credence Research](https://www.credenceresearch.com/report/satellite-simulator-market), [GMI](https://gminsights.com/industry-analysis/satellite-simulator-market/market-size) |
| Cyber ranges & simulation platforms (global) | USD 1.1–3.0 bn | 9–16 % CAGR | [Mordor Intelligence](https://www.mordorintelligence.com/industry-reports/cyber-ranges-and-simulation-platforms-market), [Fortune Business Insights](https://www.fortunebusinessinsights.com/cyber-range-market-119718) |
| EU secure SATCOM data services (EU users) | > €200 m (2025) | → ~€1.2 bn by 2040 | [EUSPA EU Space Market Report](https://www.euspa.europa.eu/market-report), [Brussels Times](https://www.brusselstimes.com/2154729/eu-space-report-reveals-e1-2b-surge-in-secure-satellite-demand-by-2040) |
| GNSS downstream (devices + services) | ~€300 bn (2024) | → > €580 bn by 2034 | [EUSPA](https://www.euspa.europa.eu/market-report), [GPS World](https://www.gpsworld.com/euspa-launches-new-eu-space-market-report-strong-gnss-growth-predicted/) |

**Positioning:** MINERVA sits where *space cybersecurity* (assessment/testing services) meets
*satellite simulation*. The sources do not size that intersection or its European share, so no
SAM/SOM number is claimed. **Hypothesis to validate:** the reachable first market is the set of EU
ground-segment operators and satcom integrators that NIS2 already obliges to do risk assessment, plus
IRIS²/GOVSATCOM suppliers.

## 3. Customers and the job they hire MINERVA for

| Segment (hypothesis) | Their job | MINERVA feature that does it |
|---|---|---|
| Ground-segment & gateway operators (NIS2 essential entities) | Evidence for NIS2 / EU Space Act risk assessment; prove redundancy | Dependency graph with common-cause detection; gateway/backhaul/site-power incidents; Space Assurance Contracts with Pass/Fail/**Unknown** |
| Satcom system integrators (IRIS²/GOVSATCOM supply chain) | Compare architectures before procurement | Side-by-side configurations (Ku fallback, extra gateway, timing backup, PQ) on identical traffic/incidents/seed |
| Critical-infrastructure operators that depend on satcom/GNSS (energy, telecom) | Know which services survive a satcom or Galileo disruption | Galileo-timing holdover → service eligibility; real NAGU / receiver data; terminal-to-server service chains |
| Security teams / consultancies | Repeatable cyber exercises without touching live systems | Executable fixtures (tampered, replayed, revoked, restricted), real AES-GCM/Ed25519/ML-DSA bytes, packet-level trace |
| Crypto migration planners | Size the cost of PQC on links | Measured overhead: 583 B → 3 828 B per protected message with ML-DSA-65, capacity/delay impact per service |

## 4. Differentiation (see [COMMERCIAL.md](COMMERCIAL.md) for cited competitor findings)

* **One engine across layers** — orbit → RF/weather → routing → timing → cryptography → service verdict.
  STK (geometry/RF), ns-3/OMNeT++ (protocols), Keysight/Spirent (hardware RF/GNSS) each cover a layer.
* **European data, used for decisions** — Galileo almanac, status, NAGU, EPN receiver data, Copernicus
  ERA5 and DEM, all with provenance and ablation.
* **Honest outcomes** — missing evidence is *Unknown*, never green; no aggregate "security score".
* **Executable security** — real cryptographic bytes, not icons.

## 5. Business model (hypotheses)

1. **Paid pilot** on a customer's representative architecture (scenario build + assessment report).
2. **Annual licence** per engineer/team for on-premise use (runs fully offline — a requirement for
   defence/government users).
3. **Assessment-as-a-service** for NIS2 / EU Space Act evidence packs.
4. Later: coupling to hardware-in-the-loop channel emulators.

No customers, revenue or partners exist; prices are not stated because none have been validated.

## 6. Go-to-market and validation plan

| Step | Evidence sought | Channel |
|---|---|---|
| Hackathon (CASSINI #12, Challenge 1 "Cybersecurity for space-based strategic enablers") | Jury and mentor feedback; 6 months CASSINI mentoring for top-3 teams | [CASSINI Hackathons](https://www.cassini.eu/hackathons/) |
| 10 problem interviews with NIS2-scope ground-segment operators and satcom integrators | Is architecture-level resilience evidence a funded need? Who signs? | CASSINI mentoring network, ESA BIC, national space agencies |
| 1–2 unpaid design-partner scenarios | Calibration data for RF/equipment; which reports they need | Integrators in the IRIS² / GOVSATCOM supply chain |
| First paid pilot | Willingness to pay | — |

## 7. Risks

| Risk | Mitigation |
|---|---|
| Incumbents (STK, Keysight) add cross-layer features | Stay data- and regulation-specific to the EU; offline; open evidence formats |
| Model credibility (fictional parameters) | Calibrate with design partners; every model and source documented; Unknown instead of guesses |
| Long sales cycles in defence/government | Start with commercial ground-segment operators under NIS2 |
| Regulation timing (EU Space Act still in negotiation) | NIS2 already applies today |

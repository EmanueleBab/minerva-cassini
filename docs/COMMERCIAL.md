# MINERVA — product description and positioning

**Category:** satellite communications cyber resilience simulation platform.

**Problem:** satellite networks fail through interactions — orbital geometry, weather, gateways,
timing and cryptography — that are usually evaluated in separate tools. Testing them on live
infrastructure is expensive and disruptive.

**Proposition (to be validated):** cross-layer resilience and security testing of satellite
communication architectures using European space data, operational dependency modelling, executable
cryptography and service-specific acceptance criteria, in one reproducible engine.

**Initial customers (hypothesis):** satellite system integrators, secure connectivity developers, ground
segment engineering firms, satcom engineering teams. Secondary: critical infrastructure operators,
cybersecurity consultancies, research institutions.

## Comparable tools (researched 2026-11-28)

Findings come only from the cited public pages; product capabilities change, and nothing here was
verified hands-on. "Not found" means the cited sources did not mention it, not that the product lacks it.

| Tool | What the cited sources say it does | Overlap with MINERVA | Not found in the cited sources |
|---|---|---|---|
| **Ansys STK** | Mission-modelling environment; its communications capability models transmitters, receivers and antennas and runs static and dynamic link budgets over a scenario timeline; jamming/interference analysis is listed as a use case ([Ansys STK product page](https://www.ansys.com/products/missions/ansys-stk), [STK Pro brochure](https://Ansys.com/content/dam/amp/2022/june/webpage-requests/stk-product-page/brochures/stk-pro-brochure.pdf)). | Orbit geometry, RF link budgets, outage planning. STK is far more mature and complete on physics. | Packet-level routing, cryptographic message protection, service acceptance criteria. |
| **ns-3 (SNS3, ns-3-leo, ns3-NTN)** | SNS3 is an ns-3 satellite module for GEO multi-spot-beam systems with DVB-S2 forward and DVB-RCS2 return link stacks, usable in real-time emulation ([ESA workshop paper, Puttonen et al.](https://indico.esa.int/event/93/contributions/3557/attachments/2837/3294/1800_Puttonen.pdf); [SimuTools 2014](https://eudl.eu/pdf/10.4108/icst.simutools.2014.254631)). ns-3-leo models LEO mega-constellation mobility and links ([IEEE Access 2022](https://doaj.org/article/8a62cdc590f54f4a89ca11602fdd5499)). | Discrete-event packet simulation over satellite links; ns-3 protocol fidelity (MAC/PHY, TCP/IP) is far deeper than MINERVA's. | European dataset ingestion, Galileo timing dependency, real cryptography, assurance contracts. |
| **OMNeT++ / INET (OS3, LEO model, ESTNeT)** | Open-source LEO constellation model on OMNeT++/INET built on OS3 ([arXiv:2109.12046](https://arxiv.org/pdf/2109.12046)); ESTNeT is an OMNeT++ space-terrestrial simulator with SGP4/TLE propagation and interference modelling ([Freimann et al. 2021](https://link.springer.com/article/10.1007/s12567-020-00316-6)). | Event-driven network simulation with SGP4 geometry (MINERVA now also uses SGP4 for GP data). | Cyber-resilience test suites, timing holdover, cryptographic verification. |
| **Keysight NTN test bed** | Hardware-in-the-loop lab: UXM 5G network emulator, PROPSIM channel emulator, UeSIM, WaveJudge; S8825A satellite channel emulation toolset with 3GPP NR-NTN LEO/MEO/GEO channel models ([5G NTN end-to-end testing app note](https://www.keysight.com/my/en/assets/3124-1275/application-notes/5G-Non-Terrestrial-Network-End-to-End-Testing.pdf.html), [S8825A](https://keysight.com/gb/en/product/S8825A/satellite-and-aerospace-channel-emulation-toolset.html)). | Satellite link degradation for testing; Keysight works on real RF hardware, MINERVA is software-only. | Dependency graphs, assurance contracts, Galileo/Copernicus data. |
| **Spirent (now part of Keysight)** | GNSS/PNT constellation simulators with jamming, spoofing and environmental effects; GSS9000 and PNT X for navigation-warfare and CRPA testing ([Keysight: Spirent is now Keysight](https://www.keysight.com/zz/en/cmp/2026/spirent.html), [GPS World 2021 simulator buyers guide](https://www.gpsworld.com/2021-simulator-buyers-guide/)). | Timing/PNT resilience. Spirent simulates GNSS RF signals; MINERVA only models reception sets and holdover. | Satcom routing and message security. |
| **ESA PRONTO** | ESA RNC project: a simulator for delivering GNSS assistance data over 5G non-terrestrial networks, described as being in its initial definition / technical-baseline phase ([ESA RNC — PRONTO](https://resilience.esa.int/archives/projects/pronto)). | Galileo + satcom interplay. | It is not described as a satellite-network digital twin or cyber-resilience tool. |
| **ESA digital-twin / resilience work** | CWTWIN: modular software digital twin for optical satellite communications ([ESA RNC — CWTWIN](https://resilience.esa.int/archives/projects/cwtwin)). ESA-RDNM4SSC: simulator of network-management architectures for secure constellations, aiming at resilience against failures and attacks ([ESA Connectivity — RDNM4SSC](https://connectivity.esa.int/projects/esardnm4ssc)). Academic DTSN framework for LEO operations ([arXiv:2608.12865](https://arxiv.org/pdf/2608.12865)). | Resilience assessment of satellite networks by simulation. | — |

**Reading of the comparison (not a market claim):** the cited sources show deep single-domain tools
(STK for geometry/RF, ns-3/OMNeT++ for protocols, Keysight/Spirent for hardware-in-the-loop RF and GNSS)
and ESA projects addressing parts of the problem. None of the sources describes the specific
combination MINERVA attempts (European data → link/timing state → routed, cryptographically protected
messages → service acceptance verdicts in one engine). That is an observation about these sources only;
no uniqueness claim is made, and MINERVA is far less mature than any of the commercial products.

## Business model hypotheses

Paid engineering pilot on a customer's representative configuration → annual per-engineer/organisation
licences, custom scenarios, model calibration, support, later hardware-in-the-loop (e.g. coupling to the
channel emulators above). No customers, partners or revenue exist; pricing and willingness to pay are
unvalidated.

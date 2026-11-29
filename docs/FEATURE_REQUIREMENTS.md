# Feature requirements derived from the market research

Source of each need: [MARKET.md](MARKET.md). Status is kept current as features land.

| # | Need (evidence) | Feature | Status |
|---|---|---|---|
| R1 | Attacks hit ground IT, ground stations and terminals; most are DDoS, 13 % ransomware (ETH CSS 2025) | Threat library: **DDoS on gateway/backhaul** (capacity exhaustion → queueing), **ransomware at a ground station** (node down until recovery) | Done |
| R2 | KA-SAT: one management-plane breach wiped tens of thousands of terminals and cascaded into wind-farm control | **Management-plane compromise** incident (all terminals of the network out until re-provisioned) + **downstream critical-infrastructure consumers** of services with downtime (and € exposure if the user supplies a cost) | Done |
| R3 | ~123 000 flights hit by GNSS interference; GNSS timing underpins grids/telecom/finance; OSNMA is Galileo's anti-spoofing answer | **Geographic GNSS jamming** (receivers within a radius lose Galileo), **GNSS spoofing** with true-vs-believed time error, **OSNMA-enabled receiver** option that detects spoofing | Done |
| R4 | NIS2 (essential entities) and the proposed EU Space Act require documented risk assessment | **Evidence pack** export mapping results to NIS2 Art. 21(2) risk-management measures and the ENISA space threat categories | Done (printable HTML evidence pack, NIS2 Art. 21(2) mapping) |
| R5 | EU PQC roadmap: critical infrastructure on PQC by 2030; hybrid transition is the usual path | **Hybrid profile** (classical + post-quantum signatures/KEM) next to classical and PQ | Done (Ed25519+ML-DSA-65 dual signatures, X25519+ML-KEM-768 combiner; +66 B over PQ-only) |
| R6 | Integrators compare architectures for their own networks (IRIS²/GOVSATCOM supply chain) | **Scenario editor** (stations, RF, services, run settings) | Done (gateways by map click, run length, OSNMA, downtime costs) |
| R7 | Single runs are sensitive to small geometry changes (observed) — evidence must be robust | **Monte-Carlo robustness** (N seeds / perturbed incident timing, pass-rate per requirement) | Done (6 seeded runs, incidents jittered ±30 s, pass-rate bars) |
| R8 | Copernicus data is the hackathon's asset; analysts need to see the ground truth at a site | **Click any map point → latest Sentinel-2 imagery** (CDSE catalogue + 10 m crop) | Done |
| R9 | Decision makers need the state at a glance | **Overview** with live contract verdicts and charts | Done |
| R10 | Buyers and juries must see who pays and why, tied to evidence | **Business case** view: cited drivers, downtime avoided per critical function from the engine (user-priced), positioning matrix from cited sources, business model, validation plan | Done |

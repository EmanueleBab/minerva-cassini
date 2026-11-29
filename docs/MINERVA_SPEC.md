# MINERVA — Product and Release Acceptance Specification

**Product:** MINERVA — Satellite Cyber Resilience Simulator  
**Tagline:** Engineering the resilience of space connectivity.  
**Specification version:** 1.0  
**Baseline for implementation review:** commit `6f446c3` (as reported by the development agent; not independently inspected for this specification)  
**Intended repository path:** `docs/MINERVA_SPEC.md`  
**Status:** Authoritative requirements and acceptance criteria, not a report of implemented features or successful tests.

## 0. How to use this specification

This document consolidates the final satellite-first product definition and subsequent validation requirements. It supersedes conflicting earlier MINERVA product directions. The simulator is the commercial product; satellite communications are its primary domain; European space data must affect calculations and outcomes; security operations must be genuine.

The development agent is currently asked to **validate the existing committed application**, not immediately modify it. Review this document section by section against commit `6f446c3`. Inspect source code, trace data flows, run builds and tests where the environment permits, and exercise the actual UI. Record discrepancies before proposing changes. Do not change implementation, test thresholds, fixtures, or this specification to manufacture compliance. Keep the baseline intact.

### Requirement levels

- **MUST / P0:** essential integrated product and hackathon release gate.
- **MUST / P1:** required complete v1 product capability; may follow the P0 vertical slice in implementation order. An incomplete P1 item must remain visible in the report and prevents a claim of full v1 compliance.
- **SHOULD:** expected quality or enhancement; deviations need justification.
- **MAY / P2:** optional future development; not a release blocker unless explicitly adopted.

Genuine data availability and physical measurement limitations are not permission to fake results. A blocked mandatory feature remains blocked. A partial demonstration can still be described honestly; it is not a fully accepted release.

### Review status vocabulary

For each requirement ID report one of `PASS`, `FAIL`, `PARTIAL`, `BLOCKED`, `NOT TESTED`, or `NOT APPLICABLE` (the last requires an explicit justification). `PASS` requires evidence appropriate to the requirement. Source code presence alone cannot establish successful runtime operation. Distinguish static inspection, executed tests, observed UI behaviour, and reference or physical validation. For operational assurance and test-case outcomes, use separate domain states: pass, fail, unknown, inconclusive, or not executed.

## 1. Product identity and commercial scope

| ID | Priority | Requirement / acceptance criterion |
|---|---|---|
| PROD-01 | P0 | MINERVA is a professional satellite communications cybersecurity simulation and resilience assessment platform. The simulator is the product, not a demo of future middleware, a video game, a generic cyber dashboard, a satellite tracker, or an operational satellite controller. |
| PROD-02 | P0 | Satellite communications are the main network being simulated. At least the bundled flagship scenario uses a genuine simulated space segment in its nominal traffic path, rather than using satellites only as decorative objects or optional terrestrial failover. |
| PROD-03 | P0 | Complete customer workflow: design infrastructure, import data, define requirements, execute controlled scenarios, trace messages, compare defences, and inspect or export an assessment. |
| PROD-04 | P0 | Target initial customers: satellite communications integrators, secure connectivity developers, ground-segment and telecom engineering teams. Commercial value is evaluating architecture and defence configurations without disturbing live systems. |
| PROD-05 | P1 | Document proposed annual software licensing, paid engineering assessments, scenario development, integration and support. Identify a realistic customer pilot and limitations. Do not invent customers, revenue, partnerships or validated willingness to pay. |
| PROD-06 | P1 | Position differentiation around cross-layer space-data-driven resilience tests, dependency modelling, service-specific acceptance criteria, executable security and reproducible comparative evidence. Compare against relevant existing products (e.g. STK, ns-3, OMNeT++, Keysight/Spirent, ESA PRONTO); avoid unsupported uniqueness or patentability claims. |

## 2. CASSINI and European space dependency

The intended challenge is Challenge 1, Cybersecurity for space-based strategic enablers, of the 12th CASSINI Hackathon. The official playbook is the competition reference; exact judging criteria and local submission rules must be verified separately.

- Playbook: https://www.cassini.eu/hackathons/sites/default/files/2026-10/Participant%20Playbook_12th%20CASSINI%20Hackathon.pdf
- Programme: https://www.cassini.eu/hackathons/
- Tools: https://www.cassini.eu/hackathons/tools

| ID | Priority | Requirement / acceptance criterion |
|---|---|---|
| EU-01 | P0 | Actual European space-derived inputs influence simulation conditions, service dependencies, connectivity, security tests or assessment outcomes. A map, satellite display or unused API wrapper does not count. |
| EU-02 | P0 | Each mandatory dataset has a traceable chain: official source → actual bytes/records → parsed fields and units → consuming algorithm → state or decision → measurable outcome → test evidence. |
| EU-03 | P0 | Independent source ablations are supported. Removing Galileo status, orbital data, weather, DEM or catalogue inputs must not silently change unrelated experimental variables. Report changed decisions or unknown/inconclusive results, not artificially forced failures. |
| EU-04 | P1 | Provide a challenge traceability matrix linking implemented functionality, European data, technical outcome and relevant challenge objective. |
| EU-05 | P0 | No fabricated European API endpoints, credentials, records or telemetry; preserve explicit source provenance and legal acquisition/redistribution constraints. |

## 3. System architecture and state ownership

Three cooperating layers feed the same simulation engine:

1. **Satellite connectivity:** orbital geometry, interfaces, link quality, capacity, ground gateways, handover, routes.
2. **Environmental intelligence:** Copernicus weather, terrain and optional additional environmental datasets.
3. **Galileo PNT and cybersecurity:** receiver observations, timing, navigation authentication, policy, identity and cryptography.

| ID | Priority | Requirement / acceptance criterion |
|---|---|---|
| ARCH-01 | P0 | One authoritative scenario state and clock own nodes, satellites, links, dependencies, environmental conditions, timing, packets, incidents and assessments. Topology, map and orbit are projections, not competing engines. |
| ARCH-02 | P0 | One scenario-specific satellite catalogue/state drives relevant calculations. Adding, removing or disabling a satellite changes its applicable connectivity or PNT contribution. No hidden global catalogue silently overrides scenario edits. |
| ARCH-03 | P0 | Deterministic event-driven simulation with stable event ordering; seeded simulation randomness is independent of cryptographically secure randomness. |
| ARCH-04 | P0 | Pause freezes simulation progression, step advances an actual scheduled event, reset invalidates pending events, and playback speed does not alter logical outcomes. |
| ARCH-05 | P0 | Distinguish simulation clock, UTC/orbital epoch, source observation time, wall-clock execution and measured crypto computation. Use explicit units and documented coordinate systems. |
| ARCH-06 | P0 | Automated assessments and interactive execution reuse the same domain engine. No predetermined or separate fake assessment model. |
| ARCH-07 | P1 | UI components do not own security, orbital, environmental, routing or assurance decisions. Core modules are independently testable. |
| ARCH-08 | P0 | Unavailable data, invalid configurations and unsupported models produce explicit errors or unknown states rather than fabricated results. |

## 4. Satellite connectivity core

### 4.1 Infrastructure and orbital data

| ID | Priority | Requirement / acceptance criterion |
|---|---|---|
| SAT-01 | P0 | Model a small LEO/MEO communications network with compatible user terminals, ground gateways, terrestrial backhaul and destination applications. Provide at least two candidate communication configurations. |
| SAT-02 | P1 | Support configurable fictional GEO satellites and compatible simulated inter-satellite connections. Optical and RF links are distinguishable. Do not auto-connect every visible pair. |
| SAT-03 | P0 | Calculate satellite positions from compatible orbital records using established mathematical propagation. SGP4 for supported GP/TLE/OMM data; appropriate Galileo almanac propagation, not an incompatible SGP4 parser. |
| SAT-04 | P1 | Search, import, add, remove, enable/disable and restore satellites and default constellations. Imported record edits that change orbital elements are labelled synthetic variants. |
| SAT-05 | P0 | Preserve satellite identifiers, source, epoch, coordinate system, propagation model and freshness. Approximate almanac predictions are not precise ephemerides or live spacecraft telemetry. |
| SAT-06 | P0 | Galileo satellites contribute to navigation/timing, not general internet packet relaying. Communication satellites have separate modelled capabilities. |
| SAT-07 | P0 | Link eligibility requires geometric visibility, compatible interfaces and service configuration, operational endpoints, applicable environmental constraints and sufficient modelled link quality/capacity. Visibility alone is insufficient. |
| SAT-08 | P0 | Require appropriate fictional satellite terminal/gateway or explicit compatible direct-to-device service. Do not assume an ordinary smartphone can connect to arbitrary satellites. |
| SAT-09 | P1 | Orbital progression makes links eligible/ineligible at the relevant simulation epochs. Ground and orbital views show the same state. |

Public orbital source: https://celestrak.org/NORAD/elements/

### 4.2 IRIS² boundary

| ID | Priority | Requirement / acceptance criterion |
|---|---|---|
| IRIS-01 | P0 | Present the platform as independent, IRIS²-inspired multi-orbit simulation, not an official operational IRIS² digital twin. Use public architecture information only as inspiration. |
| IRIS-02 | P0 | Do not claim access to operational IRIS² SNR, beam, OISL, internal routing, ADCS, propulsion, gateway or customer telemetry. Do not invent access, operator specifications, credentials or partnerships. |
| IRIS-03 | P2 | Define clean future adapter boundaries for authorised operator telemetry and customer-specific equipment models. Advanced spacecraft health, beam management and optical-link models are optional future capabilities. |

Reference: https://resilience.esa.int/esa-programme-related-to-eu-secure-connectivity-and-iris%C2%B2

### 4.3 Link quality and adaptation

| ID | Priority | Requirement / acceptance criterion |
|---|---|---|
| LINK-01 | P0 | Implement a documented simplified physical link model using fictional configurable equipment parameters, orbital distance, elevation, free-space loss, environmental attenuation and estimated link margin. |
| LINK-02 | P0 | Model communication availability and usable capacity as functions of link conditions, not fixed flags disconnected from RF/environmental calculations. Missing necessary inputs are explicit unknowns. |
| LINK-03 | P0 | Calculate propagation, serialization, processing and queue delays separately. Free-space propagation uses distance / 299792458 m/s; serialization uses actual encoded bits / available bits per second. Do not double-count delay. |
| LINK-04 | P0 | Environmental degradation must change actual link eligibility, capacity, delay or delivery behaviour. Route choice must use those changes. |
| LINK-05 | P1 | Provide configurable communication bands (e.g. Ka, Ku, S) and documented estimates of SNR, SINR, RSSI, BER or packet-error probability where inputs and appropriate models exist. Unimplemented quantities must display Not Modelled, not invented telemetry. |
| LINK-06 | P1 | Provide supported ModCod/ACM or equivalent adaptive capacity profiles using documented reference curves or explicit synthetic engineering assumptions. A selected mode changes actual throughput/delivery behaviour. Do not claim waveform fidelity. |
| LINK-07 | P1 | Handover records old/new connection, transition duration, temporary interruption, affected attempts, queued data and outcome. No guaranteed handover success. |
| LINK-08 | P0 | On loss/degradation, evaluate compatible alternative satellite, gateway or route configurations under actual service constraints. If none qualifies, queue, expire or fail according to policy. |
| LINK-09 | P2 | Optional detailed optical pointing, spectrum/waterfall displays, beam utilisation, feeder-link metrics and spacecraft telemetry. If implemented without authorised measurements, label them as modelled/synthetic and document assumptions; never claim real IRIS² telemetry. |

The model is for comparative engineering simulation, not certified RF design, waveform emulation or a real transmission/interference tool. Synthetic communication parameters must be labelled as such.

## 5. European space and environmental data

### 5.1 Mandatory source inventory

The following sources are mandatory for complete v1. The P0 integrated vertical slice must include genuine orbital inputs, real Copernicus historical environmental data and a functional Galileo timing dependency. Existing official Galileo and Copernicus integrations should not regress. All five earlier mandatory sources (Almanac, constellation status, NAGU, DEM and Catalogue API) remain required for full acceptance; the additional ERA5 and receiver replay requirements make the satellite-first product materially stronger.

| ID | Priority | Source | Required functional effect |
|---|---|---|---|
| DATA-01 | P0 | Galileo Almanac | Actual satellite geometry and expected visibility; use genuine XML. |
| DATA-02 | P0 | Galileo constellation status | Official service eligibility changes receiver model. |
| DATA-03 | P0 | Galileo NAGU | Actual documented service intervals generate reproducible disruption scenarios. |
| DATA-04 | P1 | Recorded Galileo receiver observations | Independent operational replay, expected/observed comparison. |
| DATA-05 | P0 | Copernicus DEM | Actual terrain samples affect relevant connection feasibility. |
| DATA-06 | P0 | Copernicus C3S ERA5 | Actual historical atmospheric/precipitation data drives simulated satellite link degradation. |
| DATA-07 | P0 | Copernicus Catalogue API | Genuine file integrity reference and protected satellite-derived data workload. |
| DATA-08 | P0 | Public compatible communication satellite orbital records | Actual geometry determines simulated connectivity. |

### 5.2 Data provenance and time

| ID | Priority | Requirement / acceptance criterion |
|---|---|---|
| DATA-09 | P0 | Record source URL, dataset ID, original format, retrieval date, observation epoch/time system, units, coverage, freshness, processing method, limitations and hash where applicable. Preserve sufficient source evidence for repeatability. |
| DATA-10 | P0 | Use temporally compatible orbit, receiver and service records. Convert GNSS time to UTC properly. Do not silently apply current status to historic observations. Historical weather at another epoch, if deliberately replayed, is an explicitly labelled counterfactual scenario, not a simultaneous historical event. |
| DATA-11 | P0 | Distinguish official/recorded data, calculated values, modelled estimates, synthetic perturbations and unknowns. Cached information is not live telemetry. |
| DATA-12 | P1 | Functional Data Sources panel exposes actual imported records and consuming model, not just a list of links. |
| DATA-13 | P0 | Default demo runs offline using legally distributable cached assets or documented authorised preparation. Missing credentials or unavailable source data is a documented blocker; synthetic substitution cannot pass a genuine-data requirement. |

### 5.3 Copernicus weather and attenuation

Sources:

- https://cds.climate.copernicus.eu/datasets/reanalysis-era5-single-levels
- https://cds.climate.copernicus.eu/datasets/reanalysis-era5-single-levels-timeseries
- https://www.itu.int/rec/R-REC-P.838
- https://www.itu.int/rec/R-REC-P.618

| ID | Priority | Requirement / acceptance criterion |
|---|---|---|
| ENV-01 | P0 | Acquire a genuine, manageable ERA5 historical dataset for relevant fictional ground gateway sites. Parse actual precipitation and other supported atmospheric variables. Document source and actual file evidence. |
| ENV-02 | P0 | Correctly handle variable units, accumulation intervals, resolution, interpolation, timestamps and missing data. ERA5 is reanalysis, not live radar or instantaneous local rainfall measurement. Any representative rain-rate conversion is explicitly documented. |
| ENV-03 | P0 | Use a documented supported propagation model for estimated environmental attenuation. Distinguish specific attenuation, effective path attenuation and statistical predictions. Do not claim full ITU-R compliance from one equation. |
| ENV-04 | P0 | Under otherwise identical scenario conditions, differing weather values change applicable link quality/capacity/availability and can change packet routes or delivery outcomes. Show causal evidence in event history and assessment. |
| ENV-05 | P2 | Optional Copernicus Emergency Management Service historical hazard extents may drive fictional gateway/backhaul availability scenarios. Do not infer actual infrastructure damage or turn the product into a disaster response application. |
| ENV-06 | P2 | Optional ESA Space Weather Service Network TEC/scintillation inputs, separately attributed to ESA. Use documented models or explicitly identified sensitivity assumptions; do not convert geomagnetic indices directly into arbitrary BER, bit flips or drag. |

Additional sources: https://mapping.emergency.copernicus.eu/ ; https://swe.ssa.esa.int/ ; https://swe.ssa.esa.int/tio_tcr ; https://swe.ssa.esa.int/tio_sci

### 5.4 Copernicus DEM

Source: https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM.html

| ID | Priority | Requirement / acceptance criterion |
|---|---|---|
| DEM-01 | P0 | Use actual elevation raster data for applicable terrain profiles and simplified line-of-sight/ground-link feasibility. The default Turin environment exercises relevant terrain calculations. |
| DEM-02 | P0 | Use correct coordinate/vertical references, consistent height units, documented interpolation and NoData handling. Missing coverage is Unknown, not automatically Clear. |
| DEM-03 | P1 | Document raster resolution, coverage, source epoch, sampling method and limitations. Simplified terrain visibility is not a complete RF coverage prediction. |

### 5.5 Copernicus integrity workflow

Sources:

- https://documentation.dataspace.copernicus.eu/APIs/CSVCatalogueAPI.html
- https://api.csv.dataspace.copernicus.eu/odata/v1

| ID | Priority | Requirement / acceptance criterion |
|---|---|---|
| EO-01 | P0 | Obtain a genuine supported catalogue file and the applicable publisher SHA-256 reference. Compute the hash over the exact original bytes; require exact agreement. |
| EO-02 | P0 | Protect actual file bytes using genuine cryptographic operations, transmit them through the simulated satellite network, reconstruct and verify destination content. Use actual transmitted sizes, with fragmentation or chunking semantics documented if implemented. |
| EO-03 | P0 | A modified local file or protected message fixture is rejected by the relevant genuine integrity/security mechanism. |
| EO-04 | P0 | Correctly scope provenance: a catalogue hash is not the checksum of every individual satellite imagery product; a local signature proves integrity/origin from the ingestion boundary, not physical truth of the original observation. |

## 6. Galileo PNT, timing and trust

Sources:

- https://www.gsc-europa.eu/gsc-products/almanac
- https://www.gsc-europa.eu/system-service-status/constellation-information
- https://www.gsc-europa.eu/system-service-status/nagu-information
- https://epncb.oma.be/_networkdata/siteinfo4onestation.php?station=TORI00ITA
- https://epncb.oma.be/_networkdata/data_access/dailyandhourly/
- https://developer.android.com/develop/sensors-and-location/sensors/gnss
- https://www.gsc-europa.eu/electronic-library/programme-reference-documents/galileo-in-force/osnma

| ID | Priority | Requirement / acceptance criterion |
|---|---|---|
| PNT-01 | P0 | Calculate approximate Galileo visibility from actual orbital data, scenario position and epoch. Apply scenario-specific satellite removal/disable state. |
| PNT-02 | P0 | Apply official service eligibility and applicable NAGU intervals. Preserve notice provenance and distinguish planned/service outages from synthetic local interference. |
| PNT-03 | P1 | Import and replay independent actual receiver observations (prefer compatible TORI00ITA RINEX or a compatible Android recording). Actual observations affect the operational receiver model, not only a validation report. |
| PNT-04 | P0 | Expected visibility, official eligibility, observed reception, synthetic perturbation, navigation authenticity, timing uncertainty and positioning uncertainty are separate concepts. Never copy expected satellites into observed reception and call it measured. |
| PNT-05 | P1 | Evidence-based anomaly classifications include nominal, known service disruption, unexpected reception degradation, possible interference/obstruction/receiver fault, timing inconsistency, authentication failure and insufficient evidence where supported. Explain classifications. No definitive malicious-jamming claim from generic reception loss. |
| PNT-06 | P0 | Do not infer accurate position, timing integrity or authentication from a fixed satellite count alone. Document receiver availability assumptions and uncertainty. |
| PNT-07 | P0 | Model Galileo-derived timing, independent backup timing, network-based timing and oscillator holdover with explicitly configured error bounds and dependencies. Distinguish frequency from phase/time synchronisation (e.g. SyncE alone does not supply absolute time). |
| PNT-08 | P0 | Holdover starts on actual selected-reference loss/unacceptability regardless of cause (geometry, outage, stale data, receiver state or synthetic incident). Recovery updates source state and timing error according to documented assumptions. |
| PNT-09 | P0 | Timing requirement violations affect relevant service eligibility. Physical connectivity and assured service are distinct. No unexplained fixed bandwidth penalties. |
| PNT-10 | P0 | Evaluate shared dependencies: a nominal backup timing source that depends on the same unavailable reference must not be considered independent. |
| PNT-11 | P1 | Investigate or integrate genuine OSNMA reference-vector verification using supported implementation and compatible navigation messages. If unimplemented, show Not Modelled/Unknown; never show Verified by a synthetic flag. OSNMA authenticates navigation messages, not all ranging signals or receiver position. |
| PNT-12 | P2 | HAS may inform positioning uncertainty through appropriate processing; it does not provide antenna attitude/pointing. SAS, restricted PRS and hypothetical IRIS² positioning must respect actual maturity/access conditions. No invented operational fallback or definitive EW-zone classification. |

## 7. Real cryptography and cybersecurity

All adversarial events are controlled local fixtures in fictional simulations. The application must not perform real radio interference, unauthorised interception or external exploitation, or control operational satellites/infrastructure.

| ID | Priority | Requirement / acceptance criterion |
|---|---|---|
| SEC-01 | P0 | Execute actual AES-256-GCM, Ed25519, X25519, SHA-256 and appropriate standardised key derivation (e.g. HKDF-SHA-256) using maintained implementations; use secure randomness. No fake ciphertext, signatures or verification booleans. |
| SEC-02 | P1 | Execute genuine ML-KEM-768 encapsulation/decapsulation and ML-DSA-65 signing/verification. Verify runtime support, measure actual sizes and benchmark durations. |
| SEC-03 | P0 | Explicitly distinguish pre-provisioned identities/keys and local key establishment from network-carried handshakes. Do not describe local provisioning as complete SATCOM handshake performance. No unreviewed custom deployment or hybrid protocol. |
| SEC-04 | P0 | Bind sender and recipient identities to protected messages, authenticate immutable security metadata, manage unique nonces and separate keys appropriately. Document actual envelope/protocol and trust assumptions. |
| SEC-05 | P0 | Destination genuinely verifies signature and authentication tag as applicable, rejects unauthenticated plaintext, enforces replay protection and identity/permission policy before application acceptance. Invalid unauthenticated traffic must not poison replay state. |
| SEC-06 | P0 | Relays forward protected messages without requiring plaintext access. Mutable routing fields are separate from immutable end-to-end protected metadata. No private keys/shared secrets exposed in UI, logs or ordinary exports. |
| SEC-07 | P0 | Controlled unknown/revoked/restricted identity, modified message, invalid tag/signature and replay fixtures exercise actual policies and cryptographic rejection. A valid signature is not proof of benign intent; do not claim protection of a fully compromised authorised endpoint. |
| SEC-08 | P1 | Classical and post-quantum profiles can be compared under equivalent network conditions. Use actual encoded overhead in transmission/capacity/delivery modelling. Display genuine computation measurements separately from modelled delay. |
| SEC-09 | P2 | Hybrid profile only if established appropriate implementation is available. Quantum adversary is a threat model, not a simulated successful break of current cryptography. Never claim quantum-proof security or NIST certification. |

References: https://csrc.nist.gov/pubs/fips/203/final ; https://csrc.nist.gov/pubs/fips/204/final ; https://csrc.nist.gov/pubs/sp/800/38/d/final ; https://www.rfc-editor.org/rfc/rfc8032.html ; https://www.rfc-editor.org/rfc/rfc7748.html ; https://www.rfc-editor.org/rfc/rfc5869.html

## 8. Network routing, event execution and packet tracer

| ID | Priority | Requirement / acceptance criterion |
|---|---|---|
| NET-01 | P0 | Model terrestrial and satellite links, actual eligibility, capacity, packet loss assumptions, queues, deadlines, retries and recovery. |
| NET-02 | P0 | Separate route feasibility (including applicable service constraints) from route optimisation. Preserve exact edge IDs, including parallel edges; executing a hop uses the selected edge or records explicit re-routing. |
| NET-03 | P0 | Reevaluate applicable eligibility and requirements as conditions change, including during transmission/recovery. Do not report service assurance from reachability alone. |
| NET-04 | P0 | No eligible route produces real queueing, expiry or failure. Retrying preserves logical message ID and creates distinct attempt IDs. Failed routes and attempts remain inspectable. |
| NET-05 | P0 | Actual encoded bytes determine serialization delay. Avoid counting payload bytes alone when security overhead exists. Apply documented link occupancy/queue semantics. |
| TRACE-01 | P0 | Operator selects source/destination, writes a synthetic message, selects applicable profile, sends, pauses, steps next event and follows actual packet progress. |
| TRACE-02 | P1 | Next hop, next packet, speed control, follow selection and recorded-event history inspection. Reviewing history is not reverse simulation unless rollback is truly implemented. |
| TRACE-03 | P0 | Record stable run, message, attempt, event, node and edge IDs, simulation timestamp, event type, result and reason. Lifecycle includes relevant policy, crypto, routing, uplink, relay, downlink, destination verification, delivery/rejection and failure/retry events. |
| TRACE-04 | P0 | Visual movement and displayed outcomes derive from real simulation events. A failed transmission cannot continue as a fictitious successful animation. |
| TRACE-05 | P1 | Contextual packet inspector exposes overview, route, processing, actual headers, security, bytes and performance. Actual ciphertext/encoded bytes, nonsecret metadata, sizes and results are inspectable. No invented IP/TCP/Ethernet headers. |
| TRACE-06 | P1 | Satellite hop inspector shows implemented band, distance, elevation, modelled signal quality, environment, available capacity, handover, delay components and outcome. Unavailable metrics are explicitly unavailable. |

## 9. Resilience and assessment engine

| ID | Priority | Requirement / acceptance criterion |
|---|---|---|
| ASSURE-01 | P0 | Separate operational dependencies from communication edges. Compute downstream consequences of satellite/gateway/timing/security/data dependencies; support alternative dependency groups and shared failures; reject or explicitly define cycles. |
| ASSURE-02 | P0 | Machine-readable Space Assurance Contracts define configurable service-specific timing, availability, latency, capacity, delivery, trust, data freshness/integrity and permitted backup requirements as supported. No universal unqualified telecom threshold. |
| ASSURE-03 | P0 | Evaluate each applicable requirement and return pass/fail/unknown/inconclusive, explanation and supporting evidence. Distinct services sharing infrastructure may have different outcomes. |
| ASSURE-04 | P0 | Operational metrics reflect exactly the requirements evaluated. A timing-only metric is not labelled complete service assurance. No arbitrary aggregate security score. |
| ASSURE-05 | P0 | Actual comparison of at least reference and one defensively changed configuration under the same incident schedule, traffic, requirements, seed and duration. Resource differences are explicit. |
| ASSURE-06 | P1 | Reusable automated test suites define configuration, datasets/epoch, traffic, incident schedule, contracts, seed, duration and acceptance criteria. Runner uses same engine as interactive mode and supports pass/fail/inconclusive/not executed. |
| ASSURE-07 | P1 | Compare relevant alternatives: environmental-aware adaptation, gateway/satellite redundancy, independent timing, classical/PQ security and combined configuration. Show when a defence does not help or causes a requirement violation. |
| ASSURE-08 | P0 | Calculate and define relevant availability, on-time and trusted delivery, delay, failures, recovery, timing violations and rejection outcomes. Denominators, units, samples and unknown values are explicit. |
| ASSURE-09 | P1 | Include handover/interruption duration, queue duration, transmitted crypto overhead and measured computation overhead. Avoid conflating simulation time with measured performance. |
| ASSURE-10 | P1 | Produce explanations and recommendations from actual results and documented rules. Do not claim globally optimal design or invent results. Optional user-supplied cost comparisons are labelled assumptions. |
| ASSURE-11 | P1 | Export structured assessment with scenario/configuration, version, seed, dataset provenance, requirements, incident schedule, results, metric definitions, assumptions and limitations. Readable report SHOULD be available; signed manifest MAY be added with correct trust scope. |

## 10. Application and user interface

| ID | Priority | Requirement / acceptance criterion |
|---|---|---|
| UI-01 | P0 | One professional desktop workspace organised around Design, Simulate and Assess. User can load scenario, run/step/reset, inspect data and compare outcomes. |
| UI-02 | P1 | Logical topology editor supports placing, connecting, moving, editing and removing infrastructure with clear distinction between communication and dependency relationships. |
| UI-03 | P1 | Real OpenStreetMap-derived worldwide map centred on Turin (approximately 45.0703 N, 7.6869 E), supports navigation and fictional infrastructure placement. Proper attribution and legally permitted offline assets; no public tile scraping. |
| UI-04 | P1 | Interactive 3D Earth with actual propagated satellite markers/orbits, tracking, ground stations, links, satellite editing/default restoration and packet visualisation. Not a static globe or decorative animation. |
| UI-05 | P0 | All implemented views share scenario, clock, selection, packets, link states and satellite state. Switching views does not reset or fork the simulation. |
| UI-06 | P1 | Compact, resizable/collapsible palette, main view, contextual inspector, technical event tables and status bar. Controls match current workflow and are accessible by keyboard where practical. |
| UI-07 | P1 | Technical interface uses restrained neutral surfaces, consistent tokens/icons, readable compact typography, visible focus, meaningful status labels and colour-independent indicators. Avoid generic SaaS cards, glassmorphism, neon, gradients, fake stats or decorative dashboards. Target WCAG 2.2 AA where applicable. |
| UI-08 | P0 | All displayed controls perform advertised actions. Unsupported controls are absent or explicitly disabled with reason. Handle loading, missing data, backend disconnection and invalid input honestly. |
| UI-09 | P1 | Data provenance inspector and satellite link inspector show real source/measurement/model distinctions. Telemetry trends derive from actual calculated or recorded values. |

Suggested libraries: React Flow for topology, MapLibre GL JS for map, CesiumJS for orbital workspace. Equivalent existing working implementations are acceptable. Performance SHOULD be maintained through lazy loading and avoiding redundant orbital/render computations.

## 11. Code, persistence and local deployment

| ID | Priority | Requirement / acceptance criterion |
|---|---|---|
| ENG-01 | P0 | Maintainable TypeScript with clear domain boundaries, explicit units, readable names, focused functions and pragmatic architecture. No needless rewrite or speculative microservices. |
| ENG-02 | P1 | Enable compatible strict compiler options: strict, noUncheckedIndexedAccess, exactOptionalPropertyTypes, noImplicitReturns, noFallthroughCasesInSwitch, noImplicitOverride, noUnusedLocals, noUnusedParameters, noPropertyAccessFromIndexSignature, forceConsistentCasingInFileNames, verbatimModuleSyntax. Document any justified exceptions, not silent disabling. |
| ENG-03 | P1 | Prefer const; let only for reassignment; never var. Avoid any, unsafe casts, unjustified non-null assertions and suppressions. Validate untrusted input as unknown at runtime. |
| ENG-04 | P0 | Supported runtime with required real crypto APIs; pinned dependency lockfile and reproducible install/build/test instructions. Prefer existing React/Vite/Node stack if sound. |
| ENG-05 | P0 | Safe local execution, input/file limits, explicit error handling, secret isolation, no unauthorised external actions. Do not claim certified or autonomous operational control. |
| ENG-06 | P1 | Versioned validated project persistence includes topology, coordinates, satellites, dependencies, requirements, incidents, data references/hashes, seed and configuration; no private keys/shared secrets in ordinary exports. Save/load preserves user work. |
| ENG-07 | P0 | Offline default scenario after installation/preparation. Required styles, fonts, maps and data are local or have documented authorised preparation. Verify offline mode rather than assuming it. |
| ENG-08 | P1 | Provide concise README, architecture, security/trust assumptions, model assumptions, data sources/licences, testing instructions and known limitations. |

## 12. Integrated flagship demonstration

**Scenario:** European Secure Satellite Connectivity — Resilience Exercise. Fictional infrastructure centred on Turin. Small LEO/MEO network, two candidate communication configurations/gateways, user terminal, destination application, backhaul, Galileo timing reference and independent timing backup. Use real orbital and environmental data with recorded or clearly labelled synthetic receiver perturbations. Choose compatible scenario epochs or document intentional counterfactual replay.

| ID | Priority | Observable acceptance sequence |
|---|---|---|
| DEMO-01 | P0 | Open bundled project and inspect actual data provenance and primary satellite communication path. |
| DEMO-02 | P0 | Send a genuinely protected message; follow exact uplink/space/downlink/terrestrial hops and actual crypto events. |
| DEMO-03 | P0 | Replay genuine historical Copernicus environmental conditions; link model calculates the resulting change and affects actual traffic. |
| DEMO-04 | P0 | Evaluate alternative gateway/satellite/configuration and show delivery, interruption, queue or failure with actual explanation. No scripted success. |
| DEMO-05 | P0 | Introduce a controlled Galileo reference degradation; inspect holdover or independent backup and service requirement effects. |
| DEMO-06 | P0 | Demonstrate actual rejection of a modified protected message or unauthorised local fixture. Verify and protect a genuine Copernicus catalogue file. |
| DEMO-07 | P1 | Compare actual classical vs PQ operations and encoded overhead under equivalent simulated link conditions. |
| DEMO-08 | P0 | Run comparable reference and defensive configurations; show actual availability, delivery, recovery and service requirement outcomes. |
| DEMO-09 | P1 | Inspect/export reproducible engineering assessment; reset and repeat in approximately five minutes without manually rebuilding scenario. |
| DEMO-10 | P0 | The essential demo runs offline after installation; no hidden dependency on remote assets or live APIs. |

## 13. Validation framework and reference tolerances

These are proposed initial MINERVA engineering acceptance thresholds for numerical implementation verification and matched reference measurements, **not official equipment certification limits or proof of physical fidelity**. Do not loosen them to make a test pass without documenting a proposed change and receiving approval. Use tighter published reference tolerances when appropriate. Keep separate analytical, independent implementation, recorded measurement and physical equipment validation statuses.

| ID | Priority | Reference test | Acceptance target / scope |
|---|---|---|---|
| VAL-01 | P0 | Orbit implementation against independent compatible calculation with identical inputs, epoch and coordinate system | Position disagreement ≤ 10 m. Not absolute orbit prediction accuracy. |
| VAL-02 | P0 | Independent skyplot using identical inputs | Azimuth/elevation difference ≤ 1° (circular azimuth, exclude undefined azimuth at zenith); correct visibility outside 1° uncertainty band around elevation mask. |
| VAL-03 | P1 | Precise orbit comparison | Use temporally compatible IGS products and report observed absolute errors separately. No fixed absolute accuracy claim for approximate almanac. |
| VAL-04 | P0 | Galileo status/NAGU import | Exact agreement for supported reference records, IDs and time intervals, with documented unsupported records. |
| VAL-05 | P1 | Actual receiver observation replay | Report precision, recall, missing expected and unexpected observations, sample count and coverage; no forced perfect visibility/reception agreement. |
| VAL-06 | P0 | Analytical holdover | Error ≤ max(1 ns, 0.1% of reference magnitude); test reference loss/recovery and threshold crossing. |
| VAL-07 | P0 | Propagation and serialization calculations | Relative error ≤ 0.1% with documented small absolute tolerance near zero; test multi-hop and encoded overhead. |
| VAL-08 | P0 | Environmental attenuation | Verify supported model against independent reference cases or published examples using identical inputs and a documented justified numerical tolerance. Check zero attenuation baseline and missing inputs. |
| VAL-09 | P0 | Terrain sampling | Agreement ≤ 0.1 m with independent reader of identical raster and interpolation/vertical-reference/NoData method. Not actual DEM terrain accuracy. |
| VAL-10 | P0 | Copernicus integrity | Exact SHA-256 match for actual original catalogue bytes, exact reconstruction on successful transmission, genuine modified content rejection. |
| VAL-11 | P0 | Classical crypto | Standard vectors where supported and actual round-trip/negative tests produce expected results. |
| VAL-12 | P1 | PQ crypto | Actual key agreement/encapsulation/signature checks and negative tests; account for ML-KEM implicit rejection semantics. No certification claim. |
| VAL-13 | P0 | Reproducibility | Same scenario, model version, data, incident schedule and seed yield equivalent logical events, routes and assessments. Keys/ciphertext and measured wall-clock durations may differ. Capture benchmark inputs if used in simulated scheduling. |
| VAL-14 | Pilot | Physical holdover | Separate calibration/validation recordings, independent clock, equipment and environment metadata; provisional error target ≤ 10% of measured maximum absolute time error subject to documented instrument uncertainty and agreed model scope. Not a hackathon gate. |
| VAL-15 | Pilot | Measured network delay | Matched calibrated configurations and independent validation traces; provisional median error ≤ max(10% of measured median, measurement uncertainty), p95 error ≤ max(20% of measured p95, measurement uncertainty). No equipment-specific claim until tested. |
| VAL-16 | P0 | Runtime regression | Build/typecheck/tests and actual integrated demo exercised; report actual commands, versions, failures and blockers. Offline execution explicitly checked. |

### 13.1 Reference receiver and epoch

Use TORI00ITA, the Turin permanent GNSS reference station, as a candidate public reference. Approximate location from earlier project planning: 45.0634° N, 7.6613° E, ellipsoidal height approximately 310.7 m. **Use the authoritative station coordinates and reference frame valid for the actual recording epoch** rather than treating these rounded values as exact. Prefer a complete 24-hour RINEX recording with compatible orbit products, e.g. 27 November 2026 if available, otherwise an earlier verified complete recording. Reuse genuine existing recordings when compatible. Preserve original file, metadata, GNSS time system, UTC conversion, observation interval and hash. No invented recording.

References: station/data URLs in section 6; https://www.igs.org/products ; https://celestrak.org/software/tutorials/sgp4-verification.php

### 13.2 Analytical holdover fixtures

Use a documented constant fractional frequency error model, for example signed time error = initial error + elapsed seconds × fractional frequency error; uncertainty bound uses appropriate absolute bounds. For zero initial offset:

| Assumed frequency error | 1 hour accumulated error |
|---|---:|
| 1 ppm | 3.6 ms |
| 10 ppb | 36 µs |
| 0.1 ppb | 0.36 µs |

Test 1 s, 10 s, 60 s, 10 min, 1 h, 4 h and 24 h. A configurable illustrative 1.5 µs timing limit may be used for a suitable timing-sensitive TDD service; it is not universal. Synthetic profiles are not measured product specifications.

### 13.3 Physical validation and packet measurements

Specific receiver, oscillator, cellular and SATCOM equipment have not been selected or measured by the project owner for this specification. Where authorised local equipment is available, collect traces with documented topology, payload/encoded size, network load, timestamps, measurement uncertainty and sample count (target ≥ 1,000 attempts per configuration where practical). Distinguish RTT from synchronised one-way delay; do not assume RTT/2 equals measured one-way delay. Loopback/LAN data must not be presented as measured satellite or cellular performance. Use separate calibration and validation data. Suggested references: https://www.rfc-editor.org/rfc/rfc7679.html and https://www.rfc-editor.org/rfc/rfc2681.html . Physical validation remains a commercial pilot requirement, not a fabricated release result.

## 14. Regression checks for previously identified architectural defects

The earlier archive audit identified the following failure modes. They are **regression targets**, not claims that commit `6f446c3` still contains the defects. Verify current behaviour independently.

| ID | Required regression case | Related requirements |
|---|---|---|
| REG-01 | Remove or disable a Galileo satellite and prove the applicable receiver calculation changes. | ARCH-02, PNT-01 |
| REG-02 | Replay independent observations and show that a difference from expected reception is assessed rather than replaced with expected observations. | DATA-04, PNT-03–05 |
| REG-03 | Trigger reference loss through at least two different mechanisms; holdover begins in both cases, and recovers correctly. | PNT-08 |
| REG-04 | Exceed a configured timing limit; distinguish physical reachability from service eligibility and assurance. | PNT-09, ASSURE-03 |
| REG-05 | Visible but incompatible satellite/terminal pair cannot communicate. | SAT-07–08 |
| REG-06 | Route selection rejects ineligible service configurations; parallel-link test confirms the executed edge matches the selected edge. | NET-02–03 |
| REG-07 | Default map/scenario is centred on Turin and uses the corresponding genuine DEM coverage; out-of-coverage terrain is Unknown. | DEM-01–02, UI-03 |
| REG-08 | Disable individual data sources independently without inadvertently changing payload or unrelated model settings. | EU-03 |
| REG-09 | Verify that each availability metric matches its documented requirement set and denominator. | ASSURE-04, ASSURE-08 |
| REG-10 | Distinct weather inputs change link conditions and traffic outcomes through actual model calculations. | ENV-04, LINK-04 |
| REG-11 | An actual protected message traverses a nominal satellite path and its recorded events correspond to actual execution. | PROD-02, TRACE-03–04, DEMO-02 |
| REG-12 | Pre-provisioned session benchmarks are not presented as network-carried post-quantum handshake performance. | SEC-03, SEC-08 |

## 15. Release gates and implementation priorities

### Gate A — Hackathon MVP

All P0 requirements must pass their applicable tests for a claim of complete MVP acceptance. The essential vertical slice is:

1. One authoritative satellite network model and real orbital calculations.
2. Compatible simulated user terminal, communications satellite, gateway and destination path.
3. Actual historical Copernicus environmental input changing link quality or availability.
4. Actual Galileo data and timing dependencies; relevant DEM and Copernicus integrity workflows.
5. Real classical cryptographic packet protection and rejection.
6. Actual packet tracing, route recovery and operational requirement evaluation.
7. Measured comparative assessment using equivalent scenario inputs.
8. Working production build and verified offline integrated scenario.

A blocked or untested P0 requirement must be highlighted. If a deadline requires demonstrating an incomplete MVP, describe the actual completed vertical slice and identify the exceptions; do not relabel the release as fully accepted.

### Gate B — Complete v1 simulation product

All applicable P0 and P1 requirements pass. This includes recorded receiver replay, full required data integrations, genuine post-quantum operations, editable satellite catalogue, worldwide map and interactive 3D Earth, handover, automated test suites, project persistence, report export and professional UI. Existing working P1 capabilities should not be removed merely because the P0 vertical slice is the implementation priority.

### Gate C — Commercial engineering pilot / production validation

Customer-defined operational requirements, representative equipment measurements, calibrated and independently validated models, documented accuracy boundaries, appropriate independent security assessment, supported deployment and customer acceptance. No claim of validated physical SATCOM behaviour, official IRIS² integration, guaranteed resilience, certification, market uniqueness or commercial production readiness until supporting evidence exists.

P2 features such as advanced beam management, detailed OISL modelling, spacecraft telemetry, hardware-in-the-loop, expanded space weather and future operator integrations must not block the essential MVP.

## 16. Required review deliverables for commit 6f446c3

Do not modify the application in the initial review. Produce a separate review report (suggested path `docs/MINERVA_SPEC_REVIEW.md`) containing:

1. **Baseline:** actual inspected commit, working tree state, Node/package manager versions, operating system, dependency installation status and test environment.
2. **Executive verdict:** whether the application is genuinely satellite-first, whether European data drives actual outcomes, and whether Gate A and Gate B pass, fail or remain unverified.
3. **Requirement matrix:** one row per requirement ID in this specification (including regression IDs). Do not silently skip sections.
4. **Data inventory:** actual source files, acquisition/observation dates, hashes, provenance, imported field counts/units, consuming functions, affected scenario decisions and evidence of actual data use. Identify stale, synthetic, blocked or unused sources explicitly.
5. **Runtime evidence:** exact commands, exit codes, relevant logs, test counts, build and offline status. Show expected vs actual numerical errors for reference tests. Tests from a previous commit are not proof of current execution.
6. **End-to-end evidence:** actual packet/attempt/edge IDs, simulated environmental change, link capacity or availability change, route or delivery outcome, Galileo timing transition, genuine cryptographic rejection and comparison results. Inspect UI behaviour as well as source code.
7. **Discrepancies:** distinguish correctness bugs, missing functionality, model limitations, unavailable data, UI problems, security concerns and unexecuted validation. Link each issue to requirement IDs and concrete file/function evidence.
8. **Prioritised remediation proposal:** smallest coherent P0 fixes first, then remaining P1. No implementation changes until review is complete and the project owner authorises them.

### Required matrix format

| Requirement ID | Priority | Status | Implementation evidence (file/function) | Verification method / command | Expected vs actual | Blocker or remediation |
|---|---|---|---|---|---|---|
| Example only | P0 | NOT TESTED | Not inspected | Not run | Unknown | Requires review |

Do not convert the example row into a claimed result. Keep code references tied to the exact inspected commit. Use `BLOCKED` for unavailable dependencies, credentials or reference material and `NOT TESTED` when verification has not been performed. Never silently count a partial, blocked or untested requirement as passed.

## 17. Final decision rule

MINERVA is accepted as the intended product when satellite communications are central to the actual execution, real European space data causes meaningful simulation changes, security operations are genuine, packet histories are accurate, and assessment results are reproducible and useful. Its interface must support the engineering workflow, not substitute for it. If the current architecture cannot meet these criteria reliably, propose a targeted refactor, partial rebuild or clean rebuild with the original work preserved; justify the choice with evidence.

**Do not validate the wrong product. Do not fake unavailable data. Do not equate source code, mathematical verification, physical calibration or commercial readiness.**

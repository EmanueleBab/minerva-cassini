# Customer validation kit

MINERVA has **no customers, pilots or letters of intent yet** (see [MARKET.md](MARKET.md) § 6). This kit
turns the next validation steps into something the team can run during and after the hackathon. Proof of
demand can only come from these conversations; nothing here replaces them.

## 1. What we need to learn (hypotheses to falsify)

| # | Hypothesis | Evidence that confirms it | Evidence that kills it |
|---|---|---|---|
| H1 | NIS2-scope ground-segment operators must *document* the resilience of their satellite links and lack a tool for it | They describe a current manual/spreadsheet process and who owns it | "Our integrator/insurer handles that" or no supervisor question so far |
| H2 | Integrators compare architectures (extra gateway, dual band, timing backup, PQC) before bids/design reviews | They name a recent decision of that kind and how it was justified | Decisions are made on cost alone or by the prime contractor |
| H3 | Galileo timing dependency (jamming/spoofing, OSNMA) is a live concern for energy/telecom users of satcom | Incident, audit finding or project on GNSS timing resilience | Timing comes from terrestrial sources only |
| H4 | Someone has budget for this evidence (pilot ≈ weeks of an engineer; licence/AaaS later) | A budget line, procurement route or a named signer | "Interesting, but no budget" from every segment |

Decision rule after 10 interviews: continue if **H1 or H2 is confirmed by ≥ 4** and **H4 by ≥ 2**
interviewees; otherwise change segment or problem.

## 2. Who to talk to (criteria, not invented names)

| Segment | Criteria | Where to find them |
|---|---|---|
| Ground-segment / teleport operators | Operates gateways or teleports in the EU; NIS2 "space" sector (ground infrastructure) | National NIS2 competent-authority registers where published; ESA/EUSPA industry days; CASSINI mentors |
| Satcom integrators | Suppliers in the IRIS² / GOVSATCOM supply chain | Public IRIS² consortium announcements; ESA ARTES project lists |
| Energy and telecom operators | Use satcom backhaul or GNSS timing for grid/telecom sync | Grid operators' public resilience reports; ENTSO-E / ETSI working groups |
| Security & PQC migration leads | Responsible for the EU PQC roadmap in critical infrastructure | National cybersecurity agencies' PQC programmes; ENISA events |

Aim for 10 conversations, at least 2 per segment.

## 3. Outreach message (adapt; send from your own account)

> Subject: 20 minutes on satellite-link resilience evidence (CASSINI Hackathon project)
>
> Hello <name>, we are building MINERVA during the CASSINI Hackathon (EU Space for Peace and Resilience):
> a simulator that shows how a satellite network and the services that depend on it behave under outages,
> weather, GNSS spoofing and cyber-attacks, using Galileo and Copernicus data, and turns the result into
> NIS2-style evidence. We are not selling anything yet — we want to learn how you handle this today.
> Would you have 20 minutes in the next two weeks?

## 4. Interview script (problem interview, ~20 min)

Ask about past behaviour, not opinions about MINERVA. Show the demo only at the end, if at all.

1. What satellite links or GNSS timing does your organisation depend on? What breaks if they fail?
2. When did you last have to *justify* the resilience of those links (audit, supervisor, customer, bid)? What did you produce?
3. Who prepared it, how long did it take, which tools did they use?
4. Have you compared alternative architectures (extra gateway, second band, backup timing, PQC)? How was the choice argued?
5. Has GNSS interference or spoofing ever affected you or your customers? What did you change afterwards?
6. Where is the budget for this kind of work today (internal team, consultant, integrator)?
7. If you could have one thing tomorrow that would make this easier, what would it be?
8. *(Only now)* 5-minute demo: Overview → threat library → Assess → evidence pack → Business case. "Which part, if any, would you use? What is missing?"
9. Who else should we talk to?

## 5. Scoring sheet (one row per interview)

| Date | Organisation type | Role | H1 | H2 | H3 | H4 | Current process / tool | Quote | Follow-up |
|---|---|---|---|---|---|---|---|---|---|
| | | | ✔ / ✘ / ? | | | | | | |

Store notes without personal data beyond what the interviewee agreed to share.

## 6. Demo path per segment

| Segment | Show | Why |
|---|---|---|
| Ground-segment operators | Ransomware / management-plane compromise → Overview impact cascade → NIS2 evidence pack | Their supervisor question |
| Integrators | Assess: 10 configurations, resilience matrix, robustness check | Architecture trade-off |
| Energy / telecom | GNSS spoofing vs meaconing; OSNMA vs independent clock; substation sync downtime in Business case | Timing dependency, € exposure with their own cost |
| Security / PQC | Packet tracer bytes: classical vs PQ vs hybrid; cost in the assessment | PQC migration effort |

## 7. Shipping what pilots will ask for

- **Run it on-premise:** `docker build -t minerva .` (verified) or the published image once the repository
  is on GitHub: push a tag `v0.1.0` and `.github/workflows/release.yml` publishes
  `ghcr.io/<owner>/minerva` after a health-check smoke test.
- **Their own network:** Design mode (gateways by map click, OSNMA, downtime costs) or a scenario JSON
  validated by `shared/schemas.ts`.

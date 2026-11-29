# Metrics and requirement definitions

Population: genuine (non-fixture) messages created early enough to complete within the run
(created + deadline + max queue ≤ end) or already completed.

| Metric | Definition |
|---|---|
| Delivery ratio | accepted / offered |
| On-time ratio | accepted with completion ≤ deadline / offered |
| Delay | completion (incl. modelled crypto processing) − creation, accepted only; mean, p95, max |
| Communication availability | fraction of 1 s samples with a route source→destination **and** the service eligibility condition true |
| Interruptions | maximal runs of unavailable samples; count, longest, total |
| Recovery time | from interruption start to the first on-time accepted message created after it ends |
| Min capacity | minimum bottleneck capacity over samples where a route existed |
| Queue duration | mean time spent queued, queued messages only |
| Timing | per-sample uncertainty; violations = samples above threshold; holdover seconds |
| Fixtures rejected/accepted | security fixtures by outcome; any acceptance fails authentication |
| Replay rejections | messages failing the replay check |
| Crypto overhead (transmitted) | protected bytes − plaintext bytes, mean |
| Crypto processing (measured) | wall-clock sum of protect/verify steps, accepted messages |

Requirement results: **Passed**, **Failed**, **Unknown** (necessary evidence missing — e.g. no DEM,
no official status, no timing estimate), **Inconclusive** (fewer samples than `minimumSamples`).
Service verdict = worst result (Failed > Unknown > Inconclusive > Passed). No aggregate score.

# Architecture

```
shared/        domain types (units in names), zod schemas
server/
  orbital/         frames, Kepler+J2, Galileo almanac, SGP4 (satellite.js), propagation dispatch
  satellite-links/ link budget, DVB-S2 MODCOD
  environment/     precipitation (ERA5), P.838/P.618 rain, terrain horizon
  network/         link eligibility, antenna assignment/handover, routing
  timing/          reception assessment, RINEX reader, holdover model
  cryptography/    native primitives, MNRV v1 protect/verify
  security/        identity registry, origination policy
  dependencies/    condition graph, cycle & common-cause detection
  simulation/      event queue, engine (single source of truth), message factory, session/playback
  assurance/       metrics, Space Assurance Contracts
  assessments/     variants, runner, report, worker thread
  data/            dataset registry & loaders: GSC status page, NAGU text, CelesTrak OMM
  scenarios/       default scenario
  http/            JSON + Server-Sent Events API, static UI
src/           React UI: Topology (SVG), World Map (MapLibre GL JS + offline Protomaps/OSM tiles),
               Orbital (CesiumJS, lazy chunk; canvas fallback without WebGL), panels, packet inspector
scripts/       build (esbuild + Cesium assets), fetch-data, fetch-basemap, assess
tests/         node:test suites (incl. real-data fixtures), Playwright smoke test and five-minute demo
```

- **One engine instance** per session (`SimulationSession`). UI views only render snapshots; the
  globe and map never propagate orbits (orbit tracks come from `/api/orbit/:id`).
- **Deterministic**: event order (time, rank, sequence); seeded choices; crypto randomness affects
  bytes only. Playback speed changes how far `runUntil` advances per wall-clock tick, never order.
- **Reset** discards the engine and its queue. Structural edits (satellites, nodes, interfaces,
  environment) are committed to the base scenario so reset/save/assessment use them.
- **Assessment** runs the same `SimulationEngine` headless in a worker thread.
- **Persistence**: versioned JSON project (`format: minerva-project`, `formatVersion: 1`), validated
  with zod on load; contains no keys.

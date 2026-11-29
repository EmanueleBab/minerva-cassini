// Mission overview time series: traffic buckets (cause → effect) and the incident timeline.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { MessageRecord } from '../shared/domain.ts';
import { missionOverview, trafficBuckets } from '../server/assurance/overview.ts';
import { emptyDatasets } from '../server/data/datasets.ts';
import { createDefaultScenario } from '../server/scenarios/defaultScenario.ts';
import { SimulationEngine } from '../server/simulation/engine.ts';

const message = (createdAtMs: number, status: MessageRecord['status'], completedAtMs: number | null = null, fixture: MessageRecord['fixture'] = null) =>
  ({ createdAtMs, status, completedAtMs, fixture }) as MessageRecord;

describe('mission overview traffic buckets', () => {
  test('counts outcomes per bucket, excludes attack fixtures and computes delay quantiles', () => {
    const buckets = trafficBuckets(
      [
        message(500, 'accepted', 600),
        message(900, 'accepted', 1200),
        message(1500, 'dropped'),
        message(2500, 'rejected'),
        message(2600, 'rejected', null, 'tamper' as MessageRecord['fixture']),
        message(3500, 'in-flight'),
      ],
      40,
      4,
      40,
    );
    assert.equal(buckets.length, 4, 'only buckets up to the current time');
    assert.deepEqual(
      buckets.map((b) => [b.delivered, b.lost, b.rejected, b.inFlight]),
      [
        [2, 0, 0, 0],
        [0, 1, 0, 0],
        [0, 0, 1, 0],
        [0, 0, 0, 1],
      ],
    );
    assert.equal(buckets[0]?.p50DelayMs, 100);
    assert.equal(buckets[0]?.p95DelayMs, 300);
    assert.equal(buckets[1]?.p95DelayMs, null);
  });

  test('the live overview carries traffic and incidents with their actual end time', () => {
    const scenario = createDefaultScenario(emptyDatasets());
    scenario.incidents = [{ id: 'R', name: 'ransom', startS: 5, endS: null, kind: { type: 'groundStationRansomware', nodeId: 'GW-A' } }];
    const engine = new SimulationEngine(scenario);
    engine.runUntil(20_000);
    let overview = missionOverview(engine);
    assert.ok(overview.traffic.length > 0);
    assert.ok(overview.traffic.reduce((sum, b) => sum + b.delivered + b.lost + b.rejected + b.inFlight, 0) > 0);
    assert.deepEqual(
      overview.incidents.map((i) => [i.id, i.type, i.active, i.endS]),
      [['R', 'groundStationRansomware', true, null]],
    );
    engine.endIncidentNow('R');
    engine.runUntil(30_000);
    overview = missionOverview(engine);
    assert.equal(overview.incidents[0]?.active, false);
    assert.equal(overview.incidents[0]?.endS, 20);
  });
});

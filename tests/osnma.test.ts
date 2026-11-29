// OSNMA (TESLA) authentication with real SHA-256 key chains, HMAC-SHA-256 tags and an Ed25519-signed
// root, and its effect in the engine: forged data is detected one subframe late; an independent time
// reference detects a time-dragging attack earlier by cross-checking.

import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { describe, test } from 'node:test';
import { emptyDatasets } from '../server/data/datasets.ts';
import { createDefaultScenario } from '../server/scenarios/defaultScenario.ts';
import { SimulationEngine } from '../server/simulation/engine.ts';
import { forgeSubframe, OsnmaBroadcaster, OsnmaVerifier } from '../server/timing/osnma.ts';

describe('OSNMA TESLA verification', () => {
  test('genuine subframes authenticate one subframe late', () => {
    const broadcaster = new OsnmaBroadcaster(1, 10);
    const verifier = new OsnmaVerifier(broadcaster.root, broadcaster.rootSignature, broadcaster.publicKey);
    assert.equal(verifier.rootAuthentic, true);
    assert.equal(verifier.receive(broadcaster.subframe(1, 'nav-1')), null, 'no key for subframe 1 yet');
    for (let index = 2; index <= 5; index++) {
      const result = verifier.receive(broadcaster.subframe(index, `nav-${index}`));
      assert.equal(result?.result, 'authenticated');
      assert.equal(result?.subframeIndex, index - 1);
    }
  });

  test('forged navigation data fails the tag once the genuine key is disclosed', () => {
    const broadcaster = new OsnmaBroadcaster(2, 10);
    const verifier = new OsnmaVerifier(broadcaster.root, broadcaster.rootSignature, broadcaster.publicKey);
    verifier.receive(broadcaster.subframe(1, 'nav-1'));
    verifier.receive(broadcaster.subframe(2, 'nav-2'));
    const forged = forgeSubframe(broadcaster.subframe(3, 'nav-3'), 'nav-3 FORGED');
    assert.equal(verifier.receive(forged)?.result, 'authenticated', 'subframe 2 was genuine');
    assert.equal(verifier.receive(broadcaster.subframe(4, 'nav-4'))?.result, 'tag-mismatch');
  });

  test('a forged key does not hash back to the chain, and a root signed by another key is rejected', () => {
    const broadcaster = new OsnmaBroadcaster(3, 10);
    const verifier = new OsnmaVerifier(broadcaster.root, broadcaster.rootSignature, broadcaster.publicKey);
    verifier.receive(broadcaster.subframe(1, 'nav-1'));
    const withFakeKey = { ...broadcaster.subframe(2, 'nav-2'), disclosedKey: Buffer.alloc(32, 7) };
    assert.equal(verifier.receive(withFakeKey)?.result, 'key-not-authentic');
    const stranger = generateKeyPairSync('ed25519');
    assert.equal(new OsnmaVerifier(broadcaster.root, broadcaster.rootSignature, stranger.publicKey).rootAuthentic, false);
  });
});

describe('spoofing detection in the engine', () => {
  const run = (configure: (scenario: ReturnType<typeof createDefaultScenario>) => void) => {
    const scenario = createDefaultScenario(emptyDatasets());
    configure(scenario);
    const engine = new SimulationEngine(scenario);
    engine.runToEnd();
    return engine;
  };
  const detection = (engine: SimulationEngine, pattern: RegExp) =>
    engine.snapshot({ running: false, speed: 1 }).log.find((entry) => entry.category === 'security' && pattern.test(entry.message));

  test('OSNMA detects the default spoofing attack (T+520 s) at a subframe boundary 30–60 s later', () => {
    const engine = run((scenario) => {
      for (const receiver of scenario.timingReceivers) receiver.osnmaEnabled = true;
    });
    const entry = detection(engine, /OSNMA subframe \d+ .*does NOT match/);
    assert.ok(entry, 'OSNMA alarm logged');
    const latencyS = entry.simTimeMs / 1000 - 520;
    assert.ok(latencyS >= 30 && latencyS <= 60, `latency ${latencyS} s`);
    assert.equal(entry.simTimeMs % 30_000, 0, 'detection happens when a key is disclosed');
  });

  test('without OSNMA or an independent reference the spoofing is never detected', () => {
    const engine = run(() => undefined);
    assert.equal(detection(engine, /OSNMA subframe|differs from/), undefined);
  });

  test('an independent reference detects the time drag by cross-check within seconds', () => {
    const engine = run((scenario) => {
      for (const reference of scenario.timingReceivers.flatMap((receiver) => receiver.references)) reference.enabled = true;
    });
    const entry = detection(engine, /differs from REF-INDEPENDENT/);
    assert.ok(entry, 'cross-check alarm logged');
    // 3 sigma of sqrt(30² + 100²) ns at 25 ns/s ≈ 12.5 s after the attack starts.
    const latencyS = entry.simTimeMs / 1000 - 520;
    assert.ok(latencyS > 10 && latencyS < 16, `latency ${latencyS} s`);
  });

  const meaconing = (scenario: ReturnType<typeof createDefaultScenario>) => {
    for (const incident of scenario.incidents) if (incident.kind.type === 'gnssSpoofing') incident.kind.method = 'meaconing';
    for (const receiver of scenario.timingReceivers) receiver.osnmaEnabled = true;
  };

  test('meaconing (authentic signals replayed) passes OSNMA and stays undetected without an independent clock', () => {
    const engine = run(meaconing);
    assert.equal(detection(engine, /OSNMA subframe .*does NOT match/), undefined, 'OSNMA tags remain valid');
    assert.ok(detection(engine, /replayed authentic Galileo signals accepted \(they pass OSNMA\)/));
  });

  test('meaconing is caught by the independent-clock cross-check', () => {
    const engine = run((scenario) => {
      meaconing(scenario);
      for (const reference of scenario.timingReceivers.flatMap((receiver) => receiver.references)) reference.enabled = true;
    });
    assert.ok(detection(engine, /differs from REF-INDEPENDENT/));
  });
});

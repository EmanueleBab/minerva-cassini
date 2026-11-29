// Interactive session: owns the authoritative engine instance, the base
// scenario it was built from and the wall-clock playback loop. Playback speed
// only changes how fast simulated time is requested; event processing is the
// same deterministic engine call.

import type { CryptoProfileId, Scenario } from '../../shared/domain.ts';
import type { LoadedDatasets } from '../data/datasets.ts';
import { withCommunicationConstellation, type CommunicationConstellationSource } from '../scenarios/defaultScenario.ts';
import { SimulationEngine } from './engine.ts';

const PLAYBACK_INTERVAL_MS = 50;

export class SimulationSession {
  private base: Scenario;
  private defaults: () => Scenario;
  /** Built-in scenario the session currently derives from (`turin` or `world`). */
  presetId = 'turin';
  private readonly datasets: LoadedDatasets;
  engine: SimulationEngine;
  private timer: NodeJS.Timeout | null = null;
  speed = 5;
  private readonly listeners = new Set<() => void>();
  private generation = 0;

  constructor(defaults: () => Scenario, datasets: LoadedDatasets) {
    this.defaults = defaults;
    this.datasets = datasets;
    this.base = defaults();
    this.engine = new SimulationEngine(this.base, { datasets });
  }

  get running(): boolean {
    return this.timer !== null;
  }

  get scenario(): Scenario {
    return this.base;
  }

  get generationId(): number {
    return this.generation;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notify(): void {
    for (const listener of this.listeners) listener();
  }

  run(): void {
    if (this.timer) return;
    let last = performance.now();
    this.timer = setInterval(() => {
      const now = performance.now();
      const elapsedWallMs = now - last;
      last = now;
      this.engine.runUntil(this.engine.simTimeMs + elapsedWallMs * this.speed);
      if (this.engine.simTimeMs >= this.engine.durationMs) this.pause();
      this.notify();
    }, PLAYBACK_INTERVAL_MS);
  }

  pause(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.notify();
  }

  /** Discards the engine (and every pending event) and rebuilds it from the base scenario. */
  reset(): void {
    this.pause();
    this.generation++;
    this.engine = new SimulationEngine(this.base, { datasets: this.datasets });
    this.notify();
  }

  /** Switches to another built-in scenario; restore-defaults and reset then follow that scenario. */
  loadPreset(presetId: string, defaults: () => Scenario): void {
    const scenario = defaults();
    this.defaults = defaults;
    this.presetId = presetId;
    this.replaceScenario(scenario);
  }

  replaceScenario(scenario: Scenario): void {
    this.base = structuredClone(scenario);
    this.reset();
  }

  restoreDefaultSatellites(): void {
    this.base = { ...this.base, satellites: this.defaults().satellites };
    this.reset();
  }

  /** Swaps the communication constellation (synthetic Walker or imported GP geometry) and resets. */
  setCommunicationConstellation(source: CommunicationConstellationSource): void {
    this.base = withCommunicationConstellation(this.base, source, this.datasets);
    this.reset();
  }

  setCryptoProfile(profile: CryptoProfileId): void {
    this.base = { ...this.base, cryptoProfile: profile };
    this.reset();
  }

  /** Keeps structural edits made through the engine (satellites, nodes) in the base scenario for reset/save. */
  commitEngineConfiguration(): void {
    this.base = {
      ...this.base,
      satellites: structuredClone(this.engine.scenario.satellites),
      groundNodes: structuredClone(this.engine.scenario.groundNodes),
      environment: { ...this.base.environment, enabled: this.engine.scenario.environment.enabled },
    };
  }
}

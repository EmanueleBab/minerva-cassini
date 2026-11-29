// Timing reference selection and oscillator holdover.
//
// Selection: highest-priority enabled reference that is currently available.
// Holdover starts whenever no reference is available — regardless of cause —
// from the uncertainty held at the moment of loss. Uncertainty growth uses the
// standard deterministic time-error model for a free-running oscillator:
//   u(t) = u0 + |y0|·t + ½·|D|·t²   (t in s, converted to ns)
// where y0 is the residual fractional frequency offset and D the aging rate.
// Random-walk noise terms are not modelled; oscillator parameters are fictional.

import type { TimingMode, TimingReceiverConfig, TimingReferenceState } from '../../shared/domain.ts';

export function holdoverUncertaintyNs(initialUncertaintyNs: number, elapsedS: number, oscillator: TimingReceiverConfig['oscillator']): number {
  const timeErrorS = Math.abs(oscillator.fractionalFrequencyOffset) * elapsedS + 0.5 * Math.abs(oscillator.agingPerSecond) * elapsedS * elapsedS;
  return initialUncertaintyNs + timeErrorS * 1e9;
}

export interface TimingEvaluation {
  mode: TimingMode;
  selectedReferenceId: string | null;
  holdoverStartedAtMs: number | null;
  estimatedUncertaintyNs: number | null;
  transition: string | null;
}

export class TimingReceiverModel {
  private mode: TimingMode = 'unavailable';
  private selectedReferenceId: string | null = null;
  private lastLockedUncertaintyNs: number | null = null;
  private holdoverStartedAtMs: number | null = null;
  readonly config: TimingReceiverConfig;

  constructor(config: TimingReceiverConfig) {
    this.config = config;
  }

  update(nowMs: number, availability: TimingReferenceState[]): TimingEvaluation {
    const previousMode = this.mode;
    const previousReference = this.selectedReferenceId;
    const candidates = this.config.references
      .filter((reference) => reference.enabled && availability.find((state) => state.id === reference.id)?.available === true)
      .sort((a, b) => a.priority - b.priority);
    const selected = candidates[0];

    let estimatedUncertaintyNs: number | null;
    if (selected) {
      this.mode = 'locked';
      this.selectedReferenceId = selected.id;
      this.holdoverStartedAtMs = null;
      this.lastLockedUncertaintyNs = selected.lockedUncertaintyNs;
      estimatedUncertaintyNs = selected.lockedUncertaintyNs;
    } else if (this.lastLockedUncertaintyNs !== null) {
      if (this.holdoverStartedAtMs === null) this.holdoverStartedAtMs = nowMs;
      this.mode = 'holdover';
      this.selectedReferenceId = null;
      estimatedUncertaintyNs = holdoverUncertaintyNs(this.lastLockedUncertaintyNs, (nowMs - this.holdoverStartedAtMs) / 1000, this.config.oscillator);
    } else {
      this.mode = 'unavailable';
      this.selectedReferenceId = null;
      estimatedUncertaintyNs = null;
    }

    let transition: string | null = null;
    if (previousMode !== this.mode || previousReference !== this.selectedReferenceId) {
      transition =
        this.mode === 'locked'
          ? `${this.config.id}: locked to ${this.selectedReferenceId ?? '?'}${previousMode === 'holdover' ? ' (holdover ended)' : ''}`
          : this.mode === 'holdover'
            ? `${this.config.id}: holdover started — no acceptable reference (${availability.map((state) => `${state.id}: ${state.reason}`).join('; ')})`
            : `${this.config.id}: no timing available`;
    }
    return {
      mode: this.mode,
      selectedReferenceId: this.selectedReferenceId,
      holdoverStartedAtMs: this.holdoverStartedAtMs,
      estimatedUncertaintyNs,
      transition,
    };
  }
}

// Downstream critical-infrastructure impact: which consumer functions lose the
// satellite services they depend on, for how long, and — only where the user
// supplied a cost per hour — the resulting € exposure. Derived from the engine's
// 1 s service-availability samples (route exists AND service eligible).

import type { CriticalSector } from '../../shared/domain.ts';
import type { SimulationEngine } from '../simulation/engine.ts';

export interface ConsumerImpact {
  consumerId: string;
  name: string;
  sector: CriticalSector;
  dependsOnServiceIds: string[];
  requiresAll: boolean;
  downtimeS: number;
  observedS: number;
  /** Down at the latest sample. */
  currentlyDown: boolean;
  outages: number;
  longestOutageS: number;
  /** downtime × user-supplied cost; null when no cost was supplied. */
  exposureEur: number | null;
}

export function computeConsumerImpact(engine: SimulationEngine): ConsumerImpact[] {
  return engine.scenario.criticalConsumers.map((consumer) => {
    const series = consumer.dependsOnServiceIds.map((serviceId) => engine.availabilitySamples.get(serviceId) ?? []);
    const length = Math.min(...series.map((samples) => samples.length));
    let downtimeS = 0;
    let outages = 0;
    let longestOutageS = 0;
    let runStart: number | null = null;
    let currentlyDown = false;
    for (let index = 0; index < (Number.isFinite(length) ? length : 0); index++) {
      const up = series.map((samples) => {
        const sample = samples[index];
        return sample !== undefined && sample.routeExists && sample.serviceEligible === true;
      });
      const down = consumer.requiresAll ? up.some((value) => !value) : up.every((value) => !value);
      const timeMs = series[0]?.[index]?.timeMs ?? 0;
      const nextMs = series[0]?.[index + 1]?.timeMs ?? timeMs + engine.scenario.geometryTickMs;
      if (down) {
        downtimeS += (nextMs - timeMs) / 1000;
        if (runStart === null) {
          runStart = timeMs;
          outages++;
        }
        longestOutageS = Math.max(longestOutageS, (nextMs - runStart) / 1000);
      } else runStart = null;
      currentlyDown = down;
    }
    const observedS =
      Number.isFinite(length) && length > 0
        ? ((series[0]?.[length - 1]?.timeMs ?? 0) - (series[0]?.[0]?.timeMs ?? 0)) / 1000 + engine.scenario.geometryTickMs / 1000
        : 0;
    return {
      consumerId: consumer.id,
      name: consumer.name,
      sector: consumer.sector,
      dependsOnServiceIds: consumer.dependsOnServiceIds,
      requiresAll: consumer.requiresAll,
      downtimeS,
      observedS,
      currentlyDown,
      outages,
      longestOutageS,
      exposureEur: consumer.costPerHourEur === null ? null : (consumer.costPerHourEur * downtimeS) / 3600,
    };
  });
}

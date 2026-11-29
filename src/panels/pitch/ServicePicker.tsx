// Service legend and picker: each service's route colour on the globe and its delivery ratio so far.
// Picking one makes the camera and the packet X-ray follow that service's packets.

import type { Scenario } from '../../../shared/domain.ts';
import type { MissionOverview } from '../../../shared/overview.ts';
import { serviceColour } from '../../views/pitchShared.ts';

export function ServicePicker({
  scenario,
  overview,
  followService,
  onFollowService,
}: {
  scenario: Scenario;
  overview: MissionOverview | null;
  followService: string | null;
  onFollowService: (serviceId: string | null) => void;
}) {
  return (
    <section className="pitch-card services" aria-label="Services">
      <div className="pitch-kicker">Follow a service · colour = route on the globe</div>
      <div className="service-grid">
        <button className={`service-chip ${followService === null ? 'on' : ''}`} onClick={() => onFollowService(null)}>
          <span className="swatch-dot" style={{ background: '#ffffff' }} /> <span className="grow">Any</span>
        </button>
        {scenario.services.map((service) => {
          const health = overview?.services.find((candidate) => candidate.serviceId === service.id);
          const ratio = health?.deliveryRatio ?? null;
          return (
            <button key={service.id} className={`service-chip ${followService === service.id ? 'on' : ''}`} onClick={() => onFollowService(service.id)}>
              <span className="swatch-dot" style={{ background: serviceColour(scenario, service.id) }} />
              <span className="grow">{service.name.split(' — ')[0]}</span>
              <span className={`mono chip-figure ${health?.verdict === 'Failed' ? 'bad' : ''}`}>{ratio === null ? '—' : `${(ratio * 100).toFixed(0)}%`}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

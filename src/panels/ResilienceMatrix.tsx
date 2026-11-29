// Configuration × service resilience matrix: every cell is a requirement verdict
// computed by the engine for that configuration (same traffic, incidents, seed).
// Status colour always comes with an icon and the delivery figure (never colour alone).

import type { VariantResultView } from '../api.ts';

const ICON: Record<string, string> = { Passed: '✓', Failed: '✕', Unknown: '?', Inconclusive: '…' };

export function ResilienceMatrix({ variants, selectedId, onSelect }: { variants: VariantResultView[]; selectedId: string; onSelect: (id: string) => void }) {
  const completed = variants.filter((variant) => variant.status === 'completed');
  const services = completed[0]?.services.map((service) => ({ id: service.serviceId, name: service.serviceName })) ?? [];
  const maxDowntime = Math.max(1, ...completed.map((variant) => (variant.consumers ?? []).reduce((sum, consumer) => sum + consumer.downtimeS, 0)));
  const maxTiming = Math.max(1000, ...completed.map((variant) => Math.max(variant.timing[0]?.maxUncertaintyNs ?? 0, variant.timing[0]?.maxTrueErrorNs ?? 0)));

  return (
    <div className="matrix" role="table" aria-label="Resilience matrix: configurations by service">
      <div
        className="matrix-row matrix-head"
        role="row"
        style={{ gridTemplateColumns: `minmax(220px, 1.4fr) repeat(${services.length}, minmax(96px, 1fr)) minmax(140px, 1fr) minmax(110px, 0.8fr)` }}
      >
        <div role="columnheader">Configuration</div>
        {services.map((service) => (
          <div key={service.id} role="columnheader">
            {service.name}
          </div>
        ))}
        <div role="columnheader">Critical-function downtime</div>
        <div role="columnheader">Worst timing</div>
      </div>
      {variants.map((variant) => {
        const downtime = (variant.consumers ?? []).reduce((sum, consumer) => sum + consumer.downtimeS, 0);
        const estimated = variant.timing[0]?.maxUncertaintyNs ?? null;
        const truth = variant.timing[0]?.maxTrueErrorNs ?? null;
        const timing = estimated === null ? truth : Math.max(estimated, truth ?? estimated);
        const hidden = truth !== null && estimated !== null && truth > estimated;
        const allPassed = variant.verdict === 'Passed';
        return (
          <div
            key={variant.variant.id}
            role="row"
            tabIndex={0}
            className={`matrix-row ${selectedId === variant.variant.id ? 'selected' : ''} ${allPassed ? 'all-passed' : ''}`}
            style={{ gridTemplateColumns: `minmax(220px, 1.4fr) repeat(${services.length}, minmax(96px, 1fr)) minmax(140px, 1fr) minmax(110px, 0.8fr)` }}
            onClick={() => onSelect(variant.variant.id)}
            onKeyDown={(event) => (event.key === 'Enter' || event.key === ' ' ? onSelect(variant.variant.id) : undefined)}
          >
            <div role="rowheader" className="matrix-config">
              <div className="matrix-config-name">
                {allPassed ? <span className="all-passed-badge">✓ all contracts met</span> : null}
                {variant.variant.name}
              </div>
              <div className="matrix-chips">
                {variant.variant.resourceDifferences.map((difference) => (
                  <span key={difference} className={`chip ${difference.startsWith('−') ? 'minus' : 'plus'}`}>
                    {difference}
                  </span>
                ))}
              </div>
            </div>
            {variant.status !== 'completed'
              ? services.map((service) => (
                  <div key={service.id} role="cell" className="matrix-cell Unknown">
                    not run
                  </div>
                ))
              : variant.services.map((service) => {
                  const ratio = service.metrics['deliveryRatio'];
                  return (
                    <div
                      key={service.serviceId}
                      role="cell"
                      className={`matrix-cell ${service.verdict}`}
                      title={
                        service.requirements
                          .filter((requirement) => requirement.status !== 'Passed')
                          .map((requirement) => `${requirement.status}: ${requirement.label}`)
                          .join('\n') || 'All requirements passed'
                      }
                    >
                      <span className="matrix-icon">{ICON[service.verdict] ?? '?'}</span>
                      <span className="matrix-figure">{typeof ratio === 'number' ? `${(ratio * 100).toFixed(1)} %` : '—'}</span>
                    </div>
                  );
                })}
            <div role="cell" className="matrix-bar-cell">
              <div className="matrix-bar">
                <span style={{ width: `${(downtime / maxDowntime) * 100}%` }} />
              </div>
              <span className="mono">{downtime.toFixed(0)} s</span>
            </div>
            <div role="cell" className="matrix-bar-cell">
              <div className="matrix-bar timing">
                <span style={{ width: `${((timing ?? 0) / maxTiming) * 100}%`, background: (timing ?? 0) > 1000 ? 'var(--bad)' : 'var(--accent)' }} />
              </div>
              <span className="mono">
                {timing === null ? '—' : `${timing.toFixed(0)} ns`}
                {hidden ? <span className="hidden-error"> ⚠ undetected</span> : null}
              </span>
            </div>
          </div>
        );
      })}
      <div className="legend-row">
        <span>
          <span className="matrix-swatch Passed">✓</span> Passed
        </span>
        <span>
          <span className="matrix-swatch Failed">✕</span> Failed
        </span>
        <span>
          <span className="matrix-swatch Unknown">?</span> Unknown (evidence missing)
        </span>
        <span className="faint">Cell figure = messages delivered. Click a row for requirement details.</span>
      </div>
    </div>
  );
}

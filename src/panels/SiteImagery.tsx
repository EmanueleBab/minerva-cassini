// Latest clear Copernicus Sentinel-2 view of every ground station (online only;
// falls back to a short message without internet). Same server-side service as
// the click-on-map imagery panel.

import { useEffect, useState } from 'react';
import type { Scenario } from '../../shared/domain.ts';

interface Scene {
  name: string;
  acquiredIso: string;
  cloudCoverPct: number | null;
}

interface SiteState {
  status: 'loading' | 'ok' | 'none' | 'error';
  scene?: Scene;
  src?: string;
  message?: string;
}

function SiteCard({ nodeId, name, latitudeDeg, longitudeDeg }: { nodeId: string; name: string; latitudeDeg: number; longitudeDeg: number }) {
  const [state, setState] = useState<SiteState>({ status: 'loading' });
  const [imageLoaded, setImageLoaded] = useState(false);
  const scene = state.status === 'ok' ? state.scene : undefined;
  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    (async () => {
      const response = await fetch(`/api/imagery/search?lat=${latitudeDeg}&lon=${longitudeDeg}&days=60`);
      const body = (await response.json()) as { scenes?: Scene[]; error?: string };
      if (cancelled) return;
      if (!response.ok) return setState({ status: 'error', message: body.error ?? `HTTP ${response.status}` });
      // Clear scenes only; the server tries them in order and returns the first usable crop.
      const candidates = (body.scenes ?? []).filter((candidate) => (candidate.cloudCoverPct ?? 100) <= 30).slice(0, 6);
      if (candidates.length === 0) return setState({ status: 'none' });
      const products = candidates.map((candidate) => candidate.name).join(',');
      const crop = await fetch(`/api/imagery/crop.png?products=${encodeURIComponent(products)}&lat=${latitudeDeg}&lon=${longitudeDeg}&size=256`);
      if (cancelled) return;
      if (crop.status === 204 || !crop.ok) return setState({ status: 'error', message: 'no usable scene' });
      objectUrl = URL.createObjectURL(await crop.blob());
      if (cancelled) return URL.revokeObjectURL(objectUrl);
      const product = crop.headers.get('x-product');
      const shown = candidates.find((candidate) => candidate.name === product) ?? candidates[0];
      setState(shown ? { status: 'ok', scene: shown, src: objectUrl } : { status: 'none' });
    })().catch(() => !cancelled && setState({ status: 'error', message: 'offline' }));
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [latitudeDeg, longitudeDeg]);

  return (
    <figure className="site-card">
      <div className="site-image">
        {state.status === 'ok' && state.src ? (
          <img
            key={state.src}
            src={state.src}
            alt={`Sentinel-2 view of ${nodeId}`}
            onLoad={() => setImageLoaded(true)}
            onError={() => setState({ status: 'error', message: 'no usable scene' })}
          />
        ) : null}
        {state.status === 'ok' && imageLoaded ? <span className="site-crosshair" aria-hidden="true" /> : null}
        {state.status === 'loading' || (state.status === 'ok' && !imageLoaded) ? <div className="site-placeholder">Fetching Sentinel-2…</div> : null}
        {state.status === 'none' ? <div className="site-placeholder">No recent scene</div> : null}
        {state.status === 'error' ? <div className="site-placeholder">Imagery needs internet ({state.message})</div> : null}
      </div>
      <figcaption>
        <strong className="mono">{nodeId}</strong> <span className="faint">{name}</span>
        <div className="faint">
          {scene
            ? `${scene.acquiredIso.slice(0, 10)} · cloud ${scene.cloudCoverPct?.toFixed(0) ?? '?'} % · 2.56 km`
            : `${latitudeDeg.toFixed(3)}°, ${longitudeDeg.toFixed(3)}°`}
        </div>
      </figcaption>
    </figure>
  );
}

export function SiteImagery({ scenario }: { scenario: Scenario }) {
  const sites = scenario.groundNodes.filter((node) => node.interfaces.length > 0);
  return (
    <section aria-label="Ground stations seen by Copernicus Sentinel-2">
      <h3 className="section">Ground stations from orbit — Copernicus Sentinel-2, latest clear pass</h3>
      <div className="site-row">
        {sites.map((node) => (
          <SiteCard key={node.id} nodeId={node.id} name={node.name} latitudeDeg={node.position.latitudeDeg} longitudeDeg={node.position.longitudeDeg} />
        ))}
      </div>
      <p className="faint" style={{ fontSize: 11 }}>
        Contains modified Copernicus Sentinel data {new Date().getUTCFullYear()}. Scenes from the Copernicus Data Space Ecosystem catalogue.
      </p>
    </section>
  );
}

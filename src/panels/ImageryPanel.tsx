// Latest Copernicus Sentinel-2 imagery at a clicked map point. Scenes come from
// the official CDSE catalogue (via the MINERVA server); the image is a 10 m
// true-colour crop centred on the point. Requires internet; the rest of MINERVA
// does not.

import { useEffect, useState } from 'react';
import { errorMessage } from '../format.ts';

interface SceneSummary {
  id: string;
  name: string;
  platform: string;
  acquiredIso: string;
  cloudCoverPct: number | null;
  tileId: string | null;
  quicklookUrl: string | null;
  catalogueUrl: string;
}

interface SceneSearch {
  scenes: SceneSummary[];
  source: string;
  attribution: string;
  searchedFromIso: string;
  /** Set when the server answered from its offline cache. */
  cachedAtIso?: string | null;
}

const CROP_PX = 512;

function preferredScene(scenes: SceneSummary[]): SceneSummary | null {
  return scenes.find((scene) => (scene.cloudCoverPct ?? 100) <= 30) ?? scenes[0] ?? null;
}

export function ImageryPanel({ latitudeDeg, longitudeDeg, onClose }: { latitudeDeg: number; longitudeDeg: number; onClose: () => void }) {
  const [search, setSearch] = useState<{ key: string; result: SceneSearch | null; error: string | null } | null>(null);
  const [chosen, setChosen] = useState<{ key: string; sceneId: string } | null>(null);
  const [imageState, setImageState] = useState<{ src: string; status: 'loading' | 'ok' | 'failed' } | null>(null);
  const key = `${latitudeDeg.toFixed(5)},${longitudeDeg.toFixed(5)}`;

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/imagery/search?lat=${latitudeDeg}&lon=${longitudeDeg}`)
      .then(async (response) => {
        const body = (await response.json()) as SceneSearch & { error?: string };
        if (cancelled) return;
        setSearch(response.ok ? { key, result: body, error: null } : { key, result: null, error: body.error ?? `HTTP ${response.status}` });
      })
      .catch((error: unknown) => !cancelled && setSearch({ key, result: null, error: errorMessage(error) }));
    return () => {
      cancelled = true;
    };
  }, [key, latitudeDeg, longitudeDeg]);

  const current = search?.key === key ? search : null;
  const scenes = current?.result?.scenes ?? [];
  const scene = (chosen?.key === key ? scenes.find((candidate) => candidate.id === chosen.sceneId) : undefined) ?? preferredScene(scenes);
  const cropSrc = scene ? `/api/imagery/crop.png?product=${encodeURIComponent(scene.name)}&lat=${latitudeDeg}&lon=${longitudeDeg}&size=${CROP_PX}` : null;
  const shown = imageState?.src === cropSrc ? imageState : cropSrc ? { src: cropSrc, status: 'loading' as const } : null;

  return (
    <aside className="imagery-panel" aria-label="Copernicus imagery at the selected point">
      <header>
        <div>
          <strong>Copernicus Sentinel-2 at this point</strong>
          <div className="faint mono">
            {latitudeDeg.toFixed(4)}°, {longitudeDeg.toFixed(4)}°
          </div>
        </div>
        <button className="btn small" onClick={onClose} aria-label="Close imagery panel">
          ✕
        </button>
      </header>

      {!current ? <div className="faint">Searching the Copernicus Data Space catalogue…</div> : null}
      {current?.error ? <div className="callout bad">{current.error}</div> : null}
      {current?.result && scenes.length === 0 ? (
        <div className="callout info">No Sentinel-2 L2A scene over this point since {current.result.searchedFromIso.slice(0, 10)}.</div>
      ) : null}

      {scene && shown ? (
        <figure className="imagery-figure">
          <div className="imagery-frame">
            {shown.status !== 'failed' ? (
              <img
                src={shown.src}
                alt={`Sentinel-2 true colour, ${scene.acquiredIso.slice(0, 10)}, centred on the selected point`}
                onLoad={() => setImageState({ src: shown.src, status: 'ok' })}
                onError={() => setImageState({ src: shown.src, status: 'failed' })}
              />
            ) : (
              <img src={`/api/imagery/quicklook/${scene.id}`} alt={`Quicklook of tile ${scene.tileId ?? ''}`} />
            )}
            {shown.status === 'ok' ? <span className="imagery-crosshair" aria-hidden="true" /> : null}
            {shown.status === 'loading' ? <div className="imagery-loading">Reading 10 m true-colour window…</div> : null}
            {shown.status === 'ok' ? (
              <div className="imagery-scale" aria-label="Scale bar 1 km">
                <span style={{ width: `${(100 / CROP_PX) * 100}%` }} />1 km
              </div>
            ) : null}
          </div>
          <figcaption className="faint">
            {shown.status === 'failed'
              ? 'Full-resolution window not available for this scene — showing the catalogue quicklook of the whole tile.'
              : `${scene.platform} · ${scene.acquiredIso.replace('T', ' ').slice(0, 16)} UTC · tile ${scene.tileId ?? '?'} · cloud ${scene.cloudCoverPct === null ? '?' : `${scene.cloudCoverPct.toFixed(1)} %`} · 10 m true colour, ${(CROP_PX * 10) / 1000} km × ${(CROP_PX * 10) / 1000} km`}
          </figcaption>
        </figure>
      ) : null}

      {scenes.length > 0 ? (
        <div className="imagery-scenes" role="listbox" aria-label="Sentinel-2 scenes, newest first">
          {scenes.map((candidate) => (
            <button
              key={candidate.id}
              role="option"
              aria-selected={candidate.id === scene?.id}
              className={`imagery-scene ${candidate.id === scene?.id ? 'selected' : ''}`}
              onClick={() => setChosen({ key, sceneId: candidate.id })}
            >
              <span className="mono">{candidate.acquiredIso.slice(0, 10)}</span>
              <span className="faint">{candidate.tileId}</span>
              <span className="cloud-bar" title={`Cloud cover ${candidate.cloudCoverPct?.toFixed(1) ?? '?'} %`}>
                <span style={{ width: `${Math.min(100, candidate.cloudCoverPct ?? 0)}%` }} />
              </span>
              <span className="mono faint">{candidate.cloudCoverPct === null ? '?' : `${candidate.cloudCoverPct.toFixed(0)}%`}</span>
            </button>
          ))}
        </div>
      ) : null}

      {current?.result ? (
        <footer className="faint">
          {current.result.attribution}. Scenes: {current.result.source}.{' '}
          <a href={`https://browser.dataspace.copernicus.eu/?zoom=13&lat=${latitudeDeg}&lng=${longitudeDeg}`} target="_blank" rel="noreferrer">
            Open in Copernicus Browser ↗
          </a>{' '}
          ·{' '}
          {current.result.cachedAtIso
            ? `Offline — showing the copy cached at ${current.result.cachedAtIso.slice(0, 16).replace('T', ' ')} UTC.`
            : 'Live; viewed scenes are cached for offline use.'}
        </footer>
      ) : null}
    </aside>
  );
}

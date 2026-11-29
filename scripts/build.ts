// Production build of the interface (esbuild). Output: dist/ — fully offline, no CDN.
// CesiumJS is split into a separately loaded chunk (dynamic import in the Orbital
// view) and its static assets (workers, NaturalEarthII imagery, widget CSS) are
// copied to dist/cesium so the globe runs without network access or an Ion token.

import { build } from 'esbuild';
import { copyFileSync, cpSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const dist = join(root, 'dist');
rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, 'assets'), { recursive: true });
await build({
  entryPoints: [join(root, 'src/main.tsx')],
  outdir: join(dist, 'assets'),
  bundle: true,
  splitting: true,
  format: 'esm',
  minify: true,
  sourcemap: true,
  target: 'es2022',
  jsx: 'automatic',
  chunkNames: 'chunks/[name]-[hash]',
  define: { 'process.env.NODE_ENV': '"production"' },
  // Imported images (the logo) are emitted next to the bundle and referenced by absolute URL.
  loader: { '.png': 'file', '.svg': 'file' },
  assetNames: 'media/[name]-[hash]',
  publicPath: '/assets/',
  logLevel: 'info',
});
// MapLibre 6 runs its tile parsing in a self-contained module worker loaded next to the bundle.
copyFileSync(join(root, 'node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs'), join(dist, 'assets/maplibre-gl-worker.mjs'));
const cesium = join(root, 'node_modules/cesium/Build/Cesium');
for (const directory of ['Workers', 'Assets', 'ThirdParty', 'Widgets']) cpSync(join(cesium, directory), join(dist, 'cesium', directory), { recursive: true });
copyFileSync(join(root, 'src/index.html'), join(dist, 'index.html'));
for (const size of [32, 180, 512]) copyFileSync(join(root, `src/assets/favicon-${size}.png`), join(dist, `favicon-${size}.png`));
console.log('Interface built to dist/ (Cesium assets in dist/cesium)');

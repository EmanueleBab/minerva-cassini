// MINERVA backend: serves the built interface and a small JSON + Server-Sent
// Events API over the single authoritative SimulationSession. Binds to
// localhost only; it is a local engineering tool, not a network service.

import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { z } from 'zod';
import {
  constellationActionSchema,
  presetActionSchema,
  controlSchema,
  environmentActionSchema,
  incidentEndSchema,
  incidentSchema,
  interfaceActionSchema,
  nodeActionSchema,
  profileActionSchema,
  projectFileSchema,
  satelliteActionSchema,
  sendSchema,
} from '../../shared/schemas.ts';
import type { Scenario } from '../../shared/domain.ts';
import { missionOverview } from '../assurance/overview.ts';
import { ImageryCache, isOfflineError } from '../imagery/cache.ts';
import { fetchQuicklook, searchScenes, trueColourCrop, type TrueColourCrop } from '../imagery/sentinel2.ts';
import { detectCryptoCapabilities } from '../cryptography/primitives.ts';
import { loadDatasets } from '../data/datasets.ts';
import { findSharedDependencies, validateDependencies } from '../dependencies/dependencyGraph.ts';
import { createDefaultScenario } from '../scenarios/defaultScenario.ts';
import { createWorldScenario, WORLD_SITE_IDS, WORLD_SITES } from '../scenarios/worldScenario.ts';
import { applyScenarioEdits, incidentReferenceErrors, scenarioEditSchema, scenarioReferenceErrors } from '../scenarios/editor.ts';
import { SimulationSession } from '../simulation/session.ts';

const ROOT = resolve(import.meta.dirname, '../..');
const DIST = join(ROOT, 'dist');
const DATA = join(ROOT, 'data');
const imageryCache = new ImageryCache(join(DATA, 'imagery-cache'));

/** Crop bytes on disk: u32 metadata length ‖ metadata JSON ‖ PNG. */
function encodeCrop(crop: TrueColourCrop): Buffer {
  const { png, ...meta } = crop;
  const json = Buffer.from(JSON.stringify(meta));
  const length = Buffer.alloc(4);
  length.writeUInt32BE(json.length, 0);
  return Buffer.concat([length, json, png]);
}

function decodeCrop(bytes: Buffer): TrueColourCrop {
  const length = bytes.readUInt32BE(0);
  const meta = JSON.parse(bytes.subarray(4, 4 + length).toString('utf8')) as Omit<TrueColourCrop, 'png'>;
  return { ...meta, png: bytes.subarray(4 + length) };
}
const PORT = Number(process.env['MINERVA_PORT'] ?? 5170);
const SITE_NODE_IDS = ['UT-TURIN', 'GW-A', 'GW-B', ...WORLD_SITE_IDS];

const datasets = loadDatasets(DATA, SITE_NODE_IDS);
const session = new SimulationSession(() => createDefaultScenario(datasets), datasets);

interface AssessmentState {
  status: 'idle' | 'running' | 'completed' | 'failed';
  startedAtIso: string | null;
  error: string | null;
  result: unknown;
  markdown: string | null;
  evidenceHtml?: string | null;
}
let assessment: AssessmentState = { status: 'idle', startedAtIso: null, error: null, result: null, markdown: null };
let robustness: { status: 'idle' | 'running' | 'completed' | 'failed'; error: string | null; results: unknown } = {
  status: 'idle',
  error: null,
  results: null,
};

function startRobustness(): void {
  if (robustness.status === 'running') throw new HttpError(409, 'A robustness check is already running');
  robustness = { status: 'running', error: null, results: null };
  const worker = new Worker(new URL('../assessments/robustnessWorker.ts', import.meta.url), {
    workerData: { scenario: session.scenario, dataDirectory: DATA, siteNodeIds: SITE_NODE_IDS, variantIds: ['reference', 'combined'], runs: 6 },
  });
  worker.once('message', (message: { ok: boolean; error?: string; results?: unknown }) => {
    robustness = message.ok
      ? { status: 'completed', error: null, results: message.results }
      : { status: 'failed', error: message.error ?? 'unknown error', results: null };
    session.notify();
  });
  worker.once('error', (error) => {
    robustness = { status: 'failed', error: error instanceof Error ? error.message : String(error), results: null };
    session.notify();
  });
}

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(payload);
}

async function readBody<T>(request: IncomingMessage, schema: z.ZodType<T>): Promise<T> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.length;
    if (size > 25_000_000) throw new HttpError(413, 'Request body too large');
    chunks.push(buffer);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw new HttpError(400, 'Body is not valid JSON');
  }
  const result = schema.safeParse(parsed);
  if (!result.success)
    throw new HttpError(400, `Invalid request: ${result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  return result.data;
}

function snapshot() {
  return session.engine.snapshot({ running: session.running, speed: session.speed });
}

function scenarioPublicView(scenario: Scenario) {
  return {
    scenario,
    dependencyErrors: validateDependencies(scenario.conditions),
    sharedDependencies: findSharedDependencies(scenario.conditions),
  };
}

function startAssessment(): void {
  if (assessment.status === 'running') throw new HttpError(409, 'An assessment is already running');
  assessment = { status: 'running', startedAtIso: new Date().toISOString(), error: null, result: null, markdown: null };
  const worker = new Worker(new URL('../assessments/worker.ts', import.meta.url), {
    workerData: { scenario: session.scenario, dataDirectory: DATA, siteNodeIds: SITE_NODE_IDS },
  });
  worker.once('message', (message: { ok: boolean; error?: string; report?: unknown; contributions?: unknown; markdown?: string; evidenceHtml?: string }) => {
    assessment = message.ok
      ? {
          ...assessment,
          status: 'completed',
          result: { report: message.report, contributions: message.contributions },
          markdown: message.markdown ?? null,
          evidenceHtml: message.evidenceHtml ?? null,
        }
      : { ...assessment, status: 'failed', error: message.error ?? 'unknown error' };
    session.notify();
  });
  worker.once('error', (error) => {
    assessment = { ...assessment, status: 'failed', error: error instanceof Error ? error.message : String(error) };
    session.notify();
  });
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.xml': 'application/xml',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.ktx2': 'image/ktx2',
  '.mvt': 'application/x-protobuf',
  '.pbf': 'application/x-protobuf',
};

const BASEMAP = join(DATA, 'basemap');

function serveStatic(pathname: string, response: ServerResponse): void {
  // Offline OSM-derived vector tiles prepared by scripts/fetch-basemap.ts live in data/basemap.
  const fromBasemap = pathname.startsWith('/basemap/');
  const base = fromBasemap ? BASEMAP : DIST;
  const relative =
    pathname === '/' ? 'index.html' : normalize(fromBasemap ? decodeURIComponent(pathname.slice('/basemap/'.length)) : pathname).replace(/^([/\\])+/, '');
  const filePath = join(base, relative);
  if (fromBasemap && (!filePath.startsWith(BASEMAP) || !existsSync(filePath))) {
    // Outside the prepared pyramid (or a glyph range not downloaded): an empty response renders nothing.
    response.writeHead(pathname.endsWith('.pbf') ? 200 : 204, { 'cache-control': 'no-store', 'content-type': 'application/x-protobuf' });
    response.end();
    return;
  }
  if (!filePath.startsWith(base) || !existsSync(filePath) || !statSync(filePath).isFile()) {
    if (!existsSync(join(DIST, 'index.html'))) {
      response.writeHead(503, { 'content-type': 'text/plain' });
      response.end('Interface not built. Run `npm run build` first.');
      return;
    }
    response.writeHead(404, { 'content-type': 'text/plain' });
    response.end('Not found');
    return;
  }
  response.writeHead(200, { 'content-type': MIME[extname(filePath)] ?? 'application/octet-stream' });
  createReadStream(filePath).pipe(response);
}

function openEventStream(request: IncomingMessage, response: ServerResponse): void {
  response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
  let pending = false;
  let lastSent = 0;
  let intervalMs = 200;
  const push = () => {
    const payload = JSON.stringify({ snapshot: snapshot(), generation: session.generationId, assessmentStatus: assessment.status, presetId: session.presetId });
    response.write(`data: ${payload}\n\n`);
    lastSent = Date.now();
    pending = false;
    // ≤ 5 snapshots/s; large (world-scale) snapshots are sent less often (about 1 MB per 200 ms). The engine is unaffected.
    intervalMs = Math.min(1000, Math.max(200, payload.length / 5000));
  };
  const unsubscribe = session.onChange(() => {
    if (pending) return;
    pending = true;
    setTimeout(push, Math.max(0, intervalMs - (Date.now() - lastSent)));
  });
  push();
  request.on('close', unsubscribe);
}

async function handleApi(request: IncomingMessage, response: ServerResponse, pathname: string): Promise<void> {
  const method = request.method ?? 'GET';
  const engine = session.engine;

  if (method === 'GET' && pathname === '/api/events') return openEventStream(request, response);
  if (method === 'GET' && pathname === '/api/state') return sendJson(response, 200, snapshot());
  if (method === 'GET' && pathname === '/api/presets')
    return sendJson(response, 200, {
      current: session.presetId,
      presets: [
        { id: 'turin', name: 'Turin — European Secure Satellite Connectivity', available: true, reason: null },
        {
          id: 'world',
          name: 'World — Global Space Ground Segment (11 real sites, real OneWeb orbits)',
          available: datasets.gp !== null,
          reason: datasets.gp ? null : 'CelesTrak GP data not loaded (npm run fetch-data)',
        },
      ],
      worldSites: WORLD_SITES,
    });
  // Online-only: latest Copernicus Sentinel-2 imagery at a map point (see server/imagery/sentinel2.ts).
  if (method === 'GET' && pathname.startsWith('/api/imagery/')) {
    const query = new URL(request.url ?? '/', 'http://localhost').searchParams;
    const latitude = Number(query.get('lat'));
    const longitude = Number(query.get('lon'));
    try {
      if (pathname === '/api/imagery/search') {
        const days = Math.min(120, Math.max(5, Number(query.get('days') ?? 45)));
        const result = await imageryCache.networkFirst('search', `${latitude.toFixed(4)},${longitude.toFixed(4)},${days}`, () =>
          searchScenes(latitude, longitude, days),
        );
        return sendJson(response, 200, { ...result.value, cachedAtIso: result.cachedAtIso });
      }
      if (pathname.startsWith('/api/imagery/quicklook/')) {
        const sceneId = decodeURIComponent(pathname.slice('/api/imagery/quicklook/'.length));
        const { value: bytes } = await imageryCache.cacheFirst(
          'quicklook',
          sceneId,
          () => fetchQuicklook(sceneId),
          (value) => value,
          (value) => value,
        );
        response.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=3600' });
        response.end(bytes);
        return;
      }
      if (pathname === '/api/imagery/crop.png') {
        // `products` = comma-separated candidates tried in order (server-side fall-through, so an unusable
        // swath-edge scene does not surface as a failed browser request); 204 when none is usable.
        const candidates = (query.get('products') ?? query.get('product') ?? '').split(',').filter(Boolean).slice(0, 6);
        const size = Number(query.get('size') ?? 512);
        let crop: Awaited<ReturnType<typeof trueColourCrop>> | null = null;
        let product = '';
        const reasons: string[] = [];
        for (const candidate of candidates) {
          try {
            crop = (
              await imageryCache.cacheFirst(
                'crop',
                `${candidate},${latitude.toFixed(5)},${longitude.toFixed(5)},${size}`,
                () => trueColourCrop(candidate, latitude, longitude, size),
                encodeCrop,
                decodeCrop,
              )
            ).value;
            product = candidate;
            break;
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (candidates.length === 1 || isOfflineError(error)) throw error;
            reasons.push(message);
          }
        }
        if (!crop) {
          response.writeHead(204, { 'x-imagery-error': encodeURIComponent(reasons.at(-1) ?? 'No candidate scene') });
          response.end();
          return;
        }
        response.writeHead(200, {
          'x-product': product,
          'content-type': 'image/png',
          'cache-control': 'private, max-age=3600',
          'x-pixel-size-m': String(crop.pixelSizeM),
          'x-source-url': crop.sourceUrl,
          'x-crs': `EPSG:${crop.epsg}`,
        });
        response.end(crop.png);
        return;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const offline = isOfflineError(error);
      return sendJson(response, offline ? 503 : 400, { error: offline ? `Imagery service unreachable (internet required): ${message}` : message });
    }
    return sendJson(response, 404, { error: 'Unknown imagery route' });
  }
  if (method === 'GET' && pathname === '/api/overview') return sendJson(response, 200, missionOverview(engine));
  if (method === 'GET' && pathname === '/api/scenario') return sendJson(response, 200, scenarioPublicView(engine.scenario));
  if (method === 'GET' && pathname === '/api/basemap') {
    const metadataPath = join(BASEMAP, 'metadata.json');
    if (!existsSync(metadataPath))
      return sendJson(response, 200, { available: false, reason: 'Offline basemap not prepared (run node scripts/fetch-basemap.ts)' });
    return sendJson(response, 200, { available: true, ...(JSON.parse(readFileSync(metadataPath, 'utf8')) as Record<string, unknown>) });
  }
  if (method === 'GET' && pathname === '/api/datasets')
    return sendJson(response, 200, {
      descriptors: datasets.descriptors,
      crypto: detectCryptoCapabilities(),
      catalogue: datasets.catalogue
        ? {
            fileName: datasets.catalogue.fileName,
            publishedSha256: datasets.catalogue.publishedSha256,
            calculatedSha256: datasets.catalogue.calculatedSha256,
            matches: datasets.catalogue.matches,
          }
        : null,
    });
  if (method === 'GET' && pathname.startsWith('/api/messages/')) {
    const id = decodeURIComponent(pathname.slice('/api/messages/'.length));
    const record = engine.message(id);
    if (!record) throw new HttpError(404, `Message ${id} not found`);
    return sendJson(response, 200, { message: record, trace: engine.traceFor(id) });
  }
  if (method === 'GET' && pathname.startsWith('/api/orbit/')) {
    const id = decodeURIComponent(pathname.slice('/api/orbit/'.length));
    if (!engine.scenario.satellites.some((satellite) => satellite.id === id)) throw new HttpError(404, `Satellite ${id} not found`);
    return sendJson(response, 200, { satelliteId: id, simTimeMs: engine.simTimeMs, frame: 'ECEF (Earth-fixed)', trackEcefM: engine.orbitTrack(id) });
  }
  if (method === 'GET' && pathname === '/api/assessment')
    return sendJson(response, 200, { status: assessment.status, startedAtIso: assessment.startedAtIso, error: assessment.error, result: assessment.result });
  if (method === 'GET' && pathname === '/api/robustness') return sendJson(response, 200, robustness);
  if (method === 'GET' && pathname === '/api/assessment/evidence.html') {
    if (!assessment.evidenceHtml) throw new HttpError(404, 'No completed assessment');
    const download = new URL(request.url ?? '/', 'http://localhost').searchParams.has('download');
    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      ...(download ? { 'content-disposition': 'attachment; filename="minerva-evidence-pack.html"' } : {}),
    });
    response.end(assessment.evidenceHtml);
    return;
  }
  if (method === 'GET' && pathname === '/api/assessment/report.md') {
    if (!assessment.markdown) throw new HttpError(404, 'No completed assessment');
    response.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': 'attachment; filename="minerva-assessment.md"' });
    response.end(assessment.markdown);
    return;
  }
  if (method === 'GET' && pathname === '/api/project') {
    session.commitEngineConfiguration();
    // Project files contain configuration only: keys are generated per run and never exported.
    response.writeHead(200, { 'content-type': 'application/json', 'content-disposition': 'attachment; filename="minerva-project.json"' });
    response.end(JSON.stringify({ format: 'minerva-project', formatVersion: 1, savedAtIso: new Date().toISOString(), scenario: session.scenario }, null, 2));
    return;
  }

  if (method !== 'POST') throw new HttpError(404, `No route ${method} ${pathname}`);

  switch (pathname) {
    case '/api/control': {
      const body = await readBody(request, controlSchema);
      switch (body.action) {
        case 'run':
          session.run();
          break;
        case 'pause':
          session.pause();
          break;
        case 'step':
          session.pause();
          engine.step();
          break;
        case 'next-hop':
          session.pause();
          engine.stepToNextHop(body.messageId);
          break;
        case 'next-packet':
          session.pause();
          engine.stepToNextMessage();
          break;
        case 'reset':
          session.reset();
          break;
        case 'speed':
          session.speed = body.speed;
          break;
        case 'seek':
          if (body.simTimeS * 1000 < engine.simTimeMs) throw new HttpError(400, 'Cannot seek backwards; reset first');
          session.pause();
          session.engine.runUntil(body.simTimeS * 1000);
          break;
      }
      break;
    }
    case '/api/send': {
      const body = await readBody(request, sendSchema);
      engine.sendMessageNow(body.serviceId, body.fixture);
      if (!session.running) engine.stepToNextMessage();
      break;
    }
    case '/api/incident': {
      const body = await readBody(request, incidentSchema);
      const referenceErrors = incidentReferenceErrors(engine.scenario, `"${body.name}"`, body.kind);
      if (referenceErrors.length > 0) throw new HttpError(400, referenceErrors.join('; '));
      engine.startIncidentNow(body.name, body.kind, body.durationS);
      if (!session.running) engine.runUntil(engine.simTimeMs);
      break;
    }
    case '/api/incident/end': {
      const body = await readBody(request, incidentEndSchema);
      engine.endIncidentNow(body.incidentId);
      if (!session.running) engine.runUntil(engine.simTimeMs);
      break;
    }
    case '/api/satellite': {
      const body = await readBody(request, satelliteActionSchema);
      if (body.action === 'enable') engine.setSatelliteEnabled(body.satelliteId, true);
      else if (body.action === 'disable') engine.setSatelliteEnabled(body.satelliteId, false);
      else if (body.action === 'remove') engine.removeSatellite(body.satelliteId);
      else if (body.action === 'add') engine.addSatellite(body.satellite);
      else session.restoreDefaultSatellites();
      if (body.action !== 'restore-defaults') session.commitEngineConfiguration();
      break;
    }
    case '/api/node': {
      const body = await readBody(request, nodeActionSchema);
      engine.setGroundNodeEnabled(body.nodeId, body.enabled);
      session.commitEngineConfiguration();
      break;
    }
    case '/api/interface': {
      const body = await readBody(request, interfaceActionSchema);
      engine.setInterfaceEnabled(body.nodeId, body.interfaceId, body.enabled);
      session.commitEngineConfiguration();
      break;
    }
    case '/api/environment': {
      const body = await readBody(request, environmentActionSchema);
      engine.setEnvironmentEnabled(body.enabled);
      session.commitEngineConfiguration();
      break;
    }
    case '/api/profile': {
      const body = await readBody(request, profileActionSchema);
      if (body.profile !== 'classical' && !detectCryptoCapabilities().postQuantum)
        throw new HttpError(409, `Post-quantum unavailable: ${detectCryptoCapabilities().postQuantumReason}`);
      session.setCryptoProfile(body.profile);
      break;
    }
    case '/api/scenario/edit': {
      const edits = await readBody(request, scenarioEditSchema.array().min(1).max(50));
      const { scenario, errors } = applyScenarioEdits(session.scenario, edits);
      if (errors.length > 0) throw new HttpError(400, `Edit rejected: ${errors.join('; ')}`);
      session.replaceScenario(scenario);
      break;
    }
    case '/api/preset': {
      const body = await readBody(request, presetActionSchema);
      if (body.id === 'world' && !datasets.gp) throw new HttpError(409, 'The world scenario needs the CelesTrak GP data (npm run fetch-data)');
      session.loadPreset(body.id, () => (body.id === 'world' ? createWorldScenario(datasets) : createDefaultScenario(datasets)));
      break;
    }
    case '/api/constellation': {
      const body = await readBody(request, constellationActionSchema);
      if (body.source === 'celestrak-gp' && !datasets.gp) throw new HttpError(409, 'No CelesTrak GP dataset is loaded (see Data sources)');
      session.setCommunicationConstellation(body.source);
      break;
    }
    case '/api/project': {
      const body = await readBody(request, projectFileSchema);
      const errors = validateDependencies(body.scenario.conditions);
      if (errors.length > 0) throw new HttpError(400, `Invalid dependencies: ${errors.join('; ')}`);
      const referenceErrors = scenarioReferenceErrors(body.scenario);
      if (referenceErrors.length > 0) throw new HttpError(400, `Invalid references: ${referenceErrors.join('; ')}`);
      session.replaceScenario(body.scenario);
      break;
    }
    case '/api/robustness/run':
      session.commitEngineConfiguration();
      startRobustness();
      break;
    case '/api/assessment/run':
      session.commitEngineConfiguration();
      startAssessment();
      break;
    default:
      throw new HttpError(404, `No route POST ${pathname}`);
  }
  session.notify();
  sendJson(response, 200, { ok: true, simTimeMs: session.engine.simTimeMs });
}

// Defence-in-depth headers. The interface needs only same-origin resources (Cesium and MapLibre
// workers are served from /cesium and /assets). CesiumJS compiles some code from strings, which
// requires 'unsafe-eval'; no inline or third-party scripts are allowed.
const SECURITY_HEADERS: Record<string, string> = {
  'content-security-policy':
    "default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' data: blob:; font-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin',
};
const STARTED_AT = Date.now();

const server = createServer((request, response) => {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.setHeader(name, value);
  const url = new URL(request.url ?? '/', 'http://localhost');
  if (url.pathname === '/api/health') {
    sendJson(response, 200, {
      status: 'ok',
      uptimeS: Math.round((Date.now() - STARTED_AT) / 1000),
      simTimeMs: session.engine.simTimeMs,
      running: session.running,
      datasetsImported: datasets.descriptors.filter((descriptor) => descriptor.status === 'Imported').length,
      runtime: process.version,
    });
    return;
  }
  const work = url.pathname.startsWith('/api/') ? handleApi(request, response, url.pathname) : Promise.resolve(serveStatic(url.pathname, response));
  work.catch((error: unknown) => {
    const status = error instanceof HttpError ? error.status : 500;
    const message = error instanceof Error ? error.message : String(error);
    if (status === 500) console.error(error);
    if (!response.headersSent) sendJson(response, status, { error: message });
    else response.end();
  });
});

const HOST = process.env['MINERVA_HOST'] ?? '127.0.0.1';
server.listen(PORT, HOST, () => {
  const capabilities = detectCryptoCapabilities();
  console.log(`MINERVA listening on http://${HOST}:${PORT}`);
  console.log(
    `Runtime ${capabilities.runtime}, OpenSSL ${capabilities.openssl}; post-quantum: ${capabilities.postQuantum ? 'available' : capabilities.postQuantumReason}`,
  );
  for (const descriptor of datasets.descriptors) console.log(`  [${descriptor.status.padEnd(11)}] ${descriptor.sourceName}`);
});

function shutdown(signal: string): void {
  console.log(`${signal} received: stopping playback and closing the server`);
  session.pause();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

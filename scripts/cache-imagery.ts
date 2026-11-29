// Pre-loads the Sentinel-2 imagery the Overview shows for every ground station into data/imagery-cache,
// so the demo works without internet afterwards. Makes the same requests as the interface, against a
// running server (default http://127.0.0.1:5170; override with MINERVA_URL).
// Usage: npm start (in another terminal), then npm run cache-imagery

const base = process.env['MINERVA_URL'] ?? 'http://127.0.0.1:5170';

interface StateNode {
  id: string;
  position: { latitudeDeg: number; longitudeDeg: number };
  interfaces: unknown[];
}
interface Scene {
  name: string;
  cloudCoverPct: number | null;
}

const { scenario } = (await (await fetch(`${base}/api/scenario`)).json()) as { scenario: { groundNodes: StateNode[] } };
let failures = 0;
for (const node of scenario.groundNodes.filter((candidate) => candidate.interfaces.length > 0)) {
  const { latitudeDeg: lat, longitudeDeg: lon } = node.position;
  const search = await fetch(`${base}/api/imagery/search?lat=${lat}&lon=${lon}&days=60`);
  const body = (await search.json()) as { scenes?: Scene[]; error?: string };
  if (!search.ok) {
    console.log(`FAIL ${node.id}: ${body.error ?? search.status}`);
    failures++;
    continue;
  }
  const candidates = (body.scenes ?? []).filter((scene) => (scene.cloudCoverPct ?? 100) <= 30).slice(0, 6);
  const products = encodeURIComponent(candidates.map((scene) => scene.name).join(','));
  const crop = await fetch(`${base}/api/imagery/crop.png?products=${products}&lat=${lat}&lon=${lon}&size=256`);
  const ok = crop.status === 200;
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${node.id}: ${ok ? (crop.headers.get('x-product') ?? '') : `HTTP ${crop.status}`}`);
}
if (failures > 0) process.exit(1);
console.log('Station imagery cached in data/imagery-cache');

// End-to-end interface smoke test (Playwright). Starts the real backend, drives
// the UI and writes screenshots to tests/ui/screenshots/. Usage: npm run test:ui
// MINERVA_URL=http://host:port npm run test:ui checks an already running instance (e.g. the Docker
// container) instead of starting one.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

const root = join(import.meta.dirname, '../..');
const port = 5183;
const baseUrl = process.env['MINERVA_URL'] ?? `http://127.0.0.1:${port}`;
const shots = join(import.meta.dirname, 'screenshots');
mkdirSync(shots, { recursive: true });
let server: ChildProcess | null = null;
if (!process.env['MINERVA_URL']) {
  const child = spawn(process.execPath, [join(root, 'server/http/server.ts')], {
    env: { ...process.env, MINERVA_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  server = child;
  await new Promise<void>((resolve, reject) => {
    child.stdout.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes('listening')) resolve();
    });
    child.once('exit', () => reject(new Error('server exited')));
  });
}

const failures: string[] = [];
const check = (condition: boolean, label: string) => {
  console.log(`${condition ? 'ok  ' : 'FAIL'} ${label}`);
  if (!condition) failures.push(label);
};
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
  const inspectorTab = (name: string) => page.getByRole('region', { name: 'Packet inspector' }).getByRole('tab', { name });
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(error.message));
  await page.goto(`${baseUrl}/`);
  await page.getByRole('button', { name: 'Simulate' }).click();
  await page.getByText('Ground and terrestrial segment').waitFor();
  check(await page.getByText('UT-TURIN').first().isVisible(), 'topology shows user terminal');
  await page.screenshot({ path: join(shots, '01-topology.png') });

  await page.getByRole('button', { name: 'Next packet' }).click();
  await page.waitForTimeout(600);
  await page.locator('table.grid tbody tr.selectable').first().click();
  await page.waitForTimeout(500);
  check(await inspectorTab('Security').isVisible(), 'packet inspector opened');
  for (let index = 0; index < 6; index++) {
    await page.getByRole('button', { name: 'Next hop' }).click();
    await page.waitForTimeout(250);
  }
  await inspectorTab('Route').click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(shots, '02-packet-route.png') });
  await inspectorTab('Security').click();
  await page.waitForTimeout(300);
  check((await page.getByText('Signature').count()) > 0, 'security tab lists signature check');
  await page.screenshot({ path: join(shots, '03-packet-security.png') });
  await inspectorTab('Bytes').click();
  await page.screenshot({ path: join(shots, '04-packet-bytes.png') });

  await page.locator('.toolbar select').selectOption('60');
  await page.getByRole('button', { name: '▶ Run' }).click();
  await page.waitForTimeout(5500);
  await page.getByRole('button', { name: '❚❚ Pause' }).click();
  await page.waitForTimeout(800);
  const clock = await page.locator('.clock').textContent();
  check(clock !== null && !clock.startsWith('T+0.'), `simulation advanced (${clock ?? ''})`);

  await page.getByRole('tab', { name: 'World Map' }).click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(shots, '05-world-map.png') });
  await page.getByRole('tab', { name: 'Orbital View' }).click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(shots, '06-orbital.png') });
  const clockAfter = await page.locator('.clock').textContent();
  check(clock === clockAfter, 'switching views preserves simulation time');

  await page.getByRole('tab', { name: 'Data sources' }).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(shots, '07-data-sources.png') });

  await page.getByRole('button', { name: 'Assess' }).click();
  await page.getByRole('button', { name: 'Run resilience test suite' }).click();
  await page.getByText('Configuration comparison').waitFor({ timeout: 120_000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(shots, '08-assessment.png'), fullPage: false });
  check(await page.getByText('Combined defensive configuration').first().isVisible(), 'assessment comparison rendered');

  await page.getByRole('button', { name: 'Simulate' }).click();
  await page.getByRole('button', { name: '⟲ Reset' }).click();
  await page.waitForTimeout(600);
  check((await page.locator('.clock').textContent())?.startsWith('T+0.000') === true, 'reset returns to T+0');
  check(consoleErrors.length === 0, `no browser console errors (${consoleErrors.slice(0, 3).join(' | ')})`);
} finally {
  await browser.close();
  server?.kill();
}
if (failures.length > 0) {
  console.error(`${failures.length} UI checks failed`);
  process.exit(1);
}

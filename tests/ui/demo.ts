// Drives the five-minute demonstration of docs/DEMO.md end to end with Playwright
// against the real backend (with whatever datasets are in data/), checks what each
// step is supposed to show, and writes screenshots to docs/screenshots/demo-*.png.
// Usage: npm run build && npm run demo:ui

import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright';

const root = join(import.meta.dirname, '../..');
const port = 5184;
const shots = join(root, 'docs/screenshots');
mkdirSync(shots, { recursive: true });
const server = spawn(process.execPath, [join(root, 'server/http/server.ts')], {
  env: { ...process.env, MINERVA_PORT: String(port) },
  stdio: ['ignore', 'pipe', 'inherit'],
});
await new Promise<void>((resolve, reject) => {
  server.stdout.on('data', (chunk: Buffer) => {
    if (chunk.toString().includes('listening')) resolve();
  });
  server.once('exit', () => reject(new Error('server exited')));
});

const failures: string[] = [];
const check = (condition: boolean, label: string) => {
  console.log(`${condition ? 'ok  ' : 'FAIL'} ${label}`);
  if (!condition) failures.push(label);
};
const shot = (page: Page, name: string) => page.screenshot({ path: join(shots, `demo-${name}.png`) });
const simSeconds = async (page: Page) => Number(/T\+([\d.]+)/.exec((await page.locator('.clock').textContent()) ?? '')?.[1] ?? 'NaN');

async function runTo(page: Page, targetS: number): Promise<number> {
  await page.getByRole('button', { name: '▶ Run' }).click();
  for (let attempt = 0; attempt < 600 && (await simSeconds(page)) < targetS; attempt++) await page.waitForTimeout(100);
  await page.getByRole('button', { name: '❚❚ Pause' }).click();
  await page.waitForTimeout(500);
  return simSeconds(page);
}

const browser = await chromium.launch();
const externalRequests: string[] = [];
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('response', (response) => {
    if (response.status() >= 400) consoleErrors.push(`HTTP ${response.status()} ${response.url()}`);
  });
  page.on('request', (request) => {
    const url = new URL(request.url());
    // blob:/data: URLs are in-memory (e.g. imagery decoded by the page), not network requests.
    if (url.protocol !== 'blob:' && url.protocol !== 'data:' && url.hostname !== '127.0.0.1') externalRequests.push(request.url());
  });
  const bottomTab = (name: string) => page.getByRole('tab', { name, exact: true }).last();
  await page.goto(`http://127.0.0.1:${port}/`);
  // 0. Overview dashboard (default landing mode).
  await page.getByText('Impact cascade').first().waitFor();
  await page.waitForTimeout(1500);
  check(await page.getByText('Impact cascade').first().isVisible(), 'overview dashboard with impact cascade is the landing page');
  await shot(page, '00-overview');
  await page.getByRole('button', { name: 'Simulate' }).click();
  await page.getByText('Ground and terrestrial segment').waitFor();

  // 1. Environment — orbital view and data sources.
  await page.getByRole('tab', { name: 'Orbital View' }).click();
  await page.waitForTimeout(6000);
  await shot(page, '01-orbital');
  await page.getByRole('tab', { name: 'Data sources' }).click();
  await page.waitForTimeout(500);
  const imported = await page.getByText('Imported', { exact: true }).count();
  check(imported >= 1, `data sources panel lists imported official datasets (${imported})`);
  await shot(page, '01-data-sources');

  // 2. Connectivity — topology and a terminal link.
  await page.getByRole('tab', { name: 'Topology' }).click();
  await page.waitForTimeout(500);
  await shot(page, '02-topology');

  // 3. Transmit — next packet, step hops, inspector.
  await page.getByRole('button', { name: 'Next packet' }).click();
  await page.waitForTimeout(600);
  await page.locator('table.grid tbody tr.selectable').first().click();
  await page.waitForTimeout(400);
  for (let index = 0; index < 6; index++) {
    await page.getByRole('button', { name: 'Next hop' }).click();
    await page.waitForTimeout(200);
  }
  const inspectorTab = (name: string) => page.getByRole('region', { name: 'Packet inspector' }).getByRole('tab', { name });
  await inspectorTab('Bytes').click();
  await page.waitForTimeout(300);
  check(
    (await page.getByRole('region', { name: 'Packet inspector' }).textContent())?.includes('4d 4e 52 56') === true,
    'Bytes tab shows the MNRV protected message bytes',
  );
  await shot(page, '03-packet-bytes');

  // 4. Environmental degradation at ~T+150 s.
  await page.getByLabel('Playback speed').selectOption({ index: (await page.getByLabel('Playback speed').locator('option').count()) - 1 });
  const t4 = await runTo(page, 150);
  await bottomTab('Environment').click();
  await page.waitForTimeout(300);
  check(/GW-A: representative rain rate [1-9]/.test(await page.content()), `rain at GW-A logged by T+${t4.toFixed(0)} s`);
  await page.getByRole('tab', { name: 'World Map' }).click();
  await page.waitForTimeout(2500);
  await shot(page, '04-world-map-rain');

  // 5–6. Recovery and Galileo timing at ~T+430 s.
  const t6 = await runTo(page, 430);
  await bottomTab('Timing').click();
  await page.waitForTimeout(300);
  check(/holdover started/.test(await page.content()), `timing holdover logged by T+${t6.toFixed(0)} s`);
  await shot(page, '06-timing-holdover');
  await bottomTab('Communication').click();
  await page.waitForTimeout(300);
  check(/Handover/.test(await page.content()), 'handovers logged');

  // 7. Cybersecurity fixtures by ~T+450 s.
  const t7 = await runTo(page, 452);
  await bottomTab('Security').click();
  await page.waitForTimeout(300);
  const rejected = (await page.content()).match(/rejected at SRV-MILAN/g)?.length ?? 0;
  check(rejected >= 6, `six security fixtures rejected by T+${t7.toFixed(0)} s (${rejected})`);
  await shot(page, '07-security');

  // 7b. Threat library: KA-SAT-style management-plane compromise, then the Overview.
  await page.getByRole('tab', { name: 'Incidents', exact: true }).click();
  await page.getByRole('button', { name: 'Management-plane compromise · all terminals' }).click();
  await page.waitForTimeout(800);
  await runTo(page, (await simSeconds(page)) + 20);
  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  await page.waitForTimeout(1500);
  const state = (await (await page.request.get(`http://127.0.0.1:${port}/api/state`)).json()) as { activeIncidents: Array<{ kind: { type: string } }> };
  check(
    state.activeIncidents.some((incident) => incident.kind.type === 'managementPlaneCompromise'),
    'management-plane compromise active while the overview is shown',
  );
  await shot(page, '07b-threat-overview');
  await page.getByRole('button', { name: 'Simulate' }).click();
  await page.waitForTimeout(500);

  // 8. Post-quantum profile.
  await page.getByRole('button', { name: 'Simulation' }).click();
  await page.getByRole('menuitem', { name: 'Post-quantum profile (reset)' }).click();
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Next packet' }).click();
  await page.waitForTimeout(600);
  check(/profile post-quantum/.test((await page.locator('.toolbar').textContent()) ?? ''), 'post-quantum profile active after reset');
  await bottomTab('Packet trace').click();
  await page.waitForTimeout(300);
  await page.locator('table.grid tbody tr.selectable').first().click();
  await page.waitForTimeout(400);
  await inspectorTab('Bytes').click();
  await page.waitForTimeout(300);
  const pqBytes = Number(/Actual encoded protected message \((\d+) B/.exec((await page.content()) ?? '')?.[1] ?? 0);
  check(pqBytes > 3300 && pqBytes < 4000, `post-quantum protected message ≈ 3.6 kB (${pqBytes} B, ML-DSA-65 signature)`);
  await shot(page, '08-post-quantum');
  await page.getByRole('button', { name: 'Simulation' }).click();
  await page.getByRole('menuitem', { name: 'Hybrid classical + PQ profile (reset)' }).click();
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Next packet' }).click();
  await page.waitForTimeout(600);
  await bottomTab('Packet trace').click();
  await page.waitForTimeout(300);
  await page.locator('table.grid tbody tr.selectable').first().click();
  await page.waitForTimeout(400);
  await inspectorTab('Bytes').click();
  await page.waitForTimeout(300);
  const hybridBytes = Number(/Actual encoded protected message \((\d+) B/.exec((await page.content()) ?? '')?.[1] ?? 0);
  check(hybridBytes > pqBytes, `hybrid protected message larger than PQ-only (${hybridBytes} B vs ${pqBytes} B)`);
  await page.getByRole('button', { name: 'Simulation' }).click();
  await page.getByRole('menuitem', { name: 'Classical profile (reset)' }).click();
  await page.waitForTimeout(600);

  // 9–10. Assessment and report export.
  await page.getByRole('button', { name: 'Assess' }).click();
  await page.getByRole('button', { name: 'Run resilience test suite' }).click();
  await page.getByText('Configuration comparison').waitFor({ timeout: 240_000 });
  await page.waitForTimeout(500);
  check(await page.getByText('Real LEO geometry (CelesTrak GP)').first().isVisible(), 'assessment includes the real-geometry (SGP4) configuration');
  await shot(page, '09-assessment');
  check(await page.getByText('Hybrid profile (classical + PQ)').first().isVisible(), 'assessment includes the hybrid profile configuration');
  check(await page.getByRole('link', { name: 'Export engineering report (.md)' }).isVisible(), 'export link visible');
  const evidence = await page.request.get(`http://127.0.0.1:${port}/api/assessment/evidence.html`);
  check(evidence.ok() && /NIS2/.test(await evidence.text()), 'NIS2 evidence pack served');
  const report = await page.request.get(`http://127.0.0.1:${port}/api/assessment/report.md`);
  const markdown = await report.text();
  check(report.ok() && markdown.startsWith('# MINERVA engineering assessment'), `engineering report served (${markdown.length} characters)`);
  // 11. Business case: the engine's downtime figures priced with user-supplied costs.
  await page.getByRole('button', { name: 'Business case', exact: true }).click();
  await page.getByText('What the defences are worth').waitFor();
  await page.waitForTimeout(800);
  const costInputs = page.getByPlaceholder('your figure');
  const inputCount = await costInputs.count();
  for (let index = 0; index < inputCount - 1; index++) await costInputs.nth(index).fill('50000');
  await costInputs.nth(inputCount - 1).fill('4');
  await page.waitForTimeout(500);
  const avoided = (await page.locator('.bc-total .kpi-value').first().textContent()) ?? '';
  check(inputCount >= 2 && /€[\d,]+/.test(avoided), `business case prices avoided downtime from user costs (${avoided})`);
  await page.locator('.bc-value').scrollIntoViewIfNeeded();
  await shot(page, '10-business-case');
  await page.locator('.bc-matrix').scrollIntoViewIfNeeded();
  check((await page.locator('.bc-matrix tbody tr').count()) === 7, 'positioning matrix lists 7 capabilities');
  await shot(page, '11-positioning');
  check(consoleErrors.length === 0, `no browser console errors (${consoleErrors.slice(0, 3).join(' | ')})`);
  check(externalRequests.length === 0, `no requests outside localhost (${externalRequests.slice(0, 3).join(' ')})`);
} finally {
  await browser.close();
  server.kill();
}
if (failures.length > 0) {
  console.error(`${failures.length} demo checks failed`);
  process.exit(1);
}
console.log('Five-minute demo completed; screenshots in docs/screenshots/demo-*.png');

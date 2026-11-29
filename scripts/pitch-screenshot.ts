// Captures docs/screenshots/pitch.png (used by the README) from a running server: opens Pitch mode on the
// world scenario, plays the story and takes a picture during the Kourou storm act.
//
// Usage: npm start (in another terminal), then node scripts/pitch-screenshot.ts [--url=http://127.0.0.1:5170]

import { join } from 'node:path';
import { chromium } from 'playwright';

const url = process.argv.find((value) => value.startsWith('--url='))?.slice(6) ?? 'http://127.0.0.1:5170';
const output = join(import.meta.dirname, '..', 'docs/screenshots/pitch.png');

const post = (path: string, body: unknown) =>
  fetch(`${url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((response) => {
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  });

await post('/api/preset', { id: 'world' });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  await page.goto(url);
  await page.getByRole('button', { name: 'Pitch', exact: true }).click();
  await page.getByRole('button', { name: '▶ Play the pitch' }).click();
  // The storm over Kourou peaks around T+75 s; at 6× that is ~12 s of wall time.
  await page.waitForTimeout(13_000);
  await page.screenshot({ path: output });
  console.log(`wrote ${output}`);
} finally {
  await browser.close();
}

// Offline imagery cache: immutable crops served from disk, searches fall back to the last answer only
// when the network is unreachable (never on other errors).

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ImageryCache } from '../server/imagery/cache.ts';

const withCache = (run: (cache: ImageryCache) => Promise<void>) => async () => {
  const directory = mkdtempSync(join(tmpdir(), 'minerva-imagery-'));
  try {
    await run(new ImageryCache(directory));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
};
const identity = (value: Buffer) => value;

test(
  'cache-first resources are produced once and then read from disk',
  withCache(async (cache) => {
    let calls = 0;
    const produce = async () => {
      calls++;
      return Buffer.from('png-bytes');
    };
    const first = await cache.cacheFirst('crop', 'k', produce, identity, identity);
    const second = await cache.cacheFirst('crop', 'k', produce, identity, identity);
    assert.equal(calls, 1);
    assert.equal(first.cached, false);
    assert.equal(second.cached, true);
    assert.equal(second.value.toString(), 'png-bytes');
  }),
);

test(
  'network-first returns the stored answer only when offline',
  withCache(async (cache) => {
    const fresh = await cache.networkFirst('search', 'p', async () => ({ scenes: 3 }));
    assert.equal(fresh.cachedAtIso, null);
    const offline = await cache.networkFirst('search', 'p', async () => {
      throw new Error('fetch failed');
    });
    assert.deepEqual(offline.value, { scenes: 3 });
    assert.match(offline.cachedAtIso ?? '', /^\d{4}-\d\d-\d\dT/);
    await assert.rejects(
      cache.networkFirst('search', 'p', async () => {
        throw new Error('Invalid Sentinel-2 L2A product name');
      }),
      /Invalid/,
    );
    await assert.rejects(
      cache.networkFirst('search', 'never-seen', async () => {
        throw new Error('fetch failed');
      }),
      /fetch failed/,
    );
  }),
);

test('an unwritable cache directory disables caching without failing requests', async () => {
  const cache = new ImageryCache(join(tmpdir(), 'minerva-imagery-\0invalid'));
  const result = await cache.cacheFirst('crop', 'k', async () => Buffer.from('x'), identity, identity);
  assert.equal(result.value.toString(), 'x');
});

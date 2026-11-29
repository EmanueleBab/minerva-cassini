// Disk cache for the online Sentinel-2 imagery service, so a site that was viewed once still shows its
// imagery without internet (e.g. on an unreliable venue network). Scene crops and quicklooks are
// immutable per product and are served cache-first; scene searches go network-first and fall back to the
// last cached answer when the services are unreachable. Cache writes are best effort: a read-only data
// directory (e.g. the Docker volume mounted :ro) simply disables caching.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const OFFLINE = /fetch failed|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|timeout|aborted|HTTP 5\d\d/i;

export function isOfflineError(error: unknown): boolean {
  return OFFLINE.test(error instanceof Error ? error.message : String(error));
}

export class ImageryCache {
  private readonly directory: string;

  constructor(directory: string) {
    this.directory = directory;
  }

  private path(kind: string, key: string, extension: string): string {
    const digest = createHash('sha256').update(key).digest('hex').slice(0, 32);
    return join(this.directory, kind, `${digest}.${extension}`);
  }

  read(kind: string, key: string, extension: string): Buffer | null {
    const file = this.path(kind, key, extension);
    try {
      return existsSync(file) ? readFileSync(file) : null;
    } catch {
      return null;
    }
  }

  write(kind: string, key: string, extension: string, bytes: Buffer | string): void {
    try {
      mkdirSync(join(this.directory, kind), { recursive: true });
      writeFileSync(this.path(kind, key, extension), bytes);
    } catch {
      /* read-only or full disk: caching is an optimisation only */
    }
  }

  /** Immutable resources: cached copy if present, otherwise produce and store. */
  async cacheFirst<T>(
    kind: string,
    key: string,
    produce: () => Promise<T>,
    encode: (value: T) => Buffer,
    decode: (bytes: Buffer) => T,
  ): Promise<{ value: T; cached: boolean }> {
    const hit = this.read(kind, key, 'bin');
    if (hit) return { value: decode(hit), cached: true };
    const value = await produce();
    this.write(kind, key, 'bin', encode(value));
    return { value, cached: false };
  }

  /** Changing resources: fresh answer when online, last stored answer when the network is unavailable. */
  async networkFirst<T>(kind: string, key: string, produce: () => Promise<T>): Promise<{ value: T; cachedAtIso: string | null }> {
    try {
      const value = await produce();
      this.write(kind, key, 'json', JSON.stringify({ storedAtIso: new Date().toISOString(), value }));
      return { value, cachedAtIso: null };
    } catch (error) {
      const hit = isOfflineError(error) ? this.read(kind, key, 'json') : null;
      if (!hit) throw error;
      const stored = JSON.parse(hit.toString('utf8')) as { storedAtIso: string; value: T };
      return { value: stored.value, cachedAtIso: stored.storedAtIso };
    }
  }
}

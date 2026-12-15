import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PersistentCache, hashCacheKeyPart } from '../../../../src/main/services/apiCache';
import { makeTempDirTracker } from '../../../helpers/tempDir';

const TTL = { memoryTtlMs: 1_000, diskTtlMs: 10_000 };

describe('PersistentCache', () => {
  const dirs = makeTempDirTracker('nh-cache-');

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(async () => {
    vi.useRealTimers();
    dirs.cleanupAll();
  });

  function newCache(opts?: { maxEntries?: number; maxBytes?: number }) {
    return new PersistentCache(dirs.create().path, opts);
  }

  // ── basic round-trip ─────────────────────────────────────────────────────

  it('round-trips a value through set and get', () => {
    const cache = newCache();
    cache.set('k', { hello: 'world' }, TTL);
    expect(cache.get('k')).toEqual({ hello: 'world' });
  });

  it('returns null for a key that was never written', () => {
    expect(newCache().get('missing')).toBeNull();
  });

  it('stores falsy values rather than treating them as absent', () => {
    const cache = newCache();
    cache.set('zero', 0, TTL);
    cache.set('empty', '', TTL);
    cache.set('false', false, TTL);
    expect(cache.get('zero')).toBe(0);
    expect(cache.get('empty')).toBe('');
    expect(cache.get('false')).toBe(false);
  });

  // ── TTL behaviour ────────────────────────────────────────────────────────

  it('expires an entry once its disk TTL passes', () => {
    const cache = newCache();
    cache.set('k', 'v', TTL);

    vi.advanceTimersByTime(TTL.diskTtlMs + 1);

    expect(cache.get('k')).toBeNull();
  });

  it('serves from disk tier after the memory TTL but before the disk TTL', () => {
    const cache = newCache();
    cache.set('k', 'v', TTL);

    vi.advanceTimersByTime(TTL.memoryTtlMs + 1);

    // Memory window has lapsed, but the entry is still valid on disk.
    expect(cache.get('k')).toBe('v');
  });

  it('grants a fresh memory window when an entry is promoted from disk', () => {
    const cache = newCache();
    cache.set('k', 'v', { memoryTtlMs: 100, diskTtlMs: 10_000 });

    vi.advanceTimersByTime(200);
    expect(cache.get('k')).toBe('v'); // promoted

    // Well past the original 100ms memory window, but inside the new one.
    vi.advanceTimersByTime(50);
    expect(cache.get('k')).toBe('v');
  });

  it('caps the promoted memory window at the remaining disk TTL', () => {
    const cache = newCache();
    cache.set('k', 'v', { memoryTtlMs: 5_000, diskTtlMs: 6_000 });

    vi.advanceTimersByTime(5_500);
    expect(cache.get('k')).toBe('v');

    // Only 500ms of disk TTL remain, so the entry cannot outlive it.
    vi.advanceTimersByTime(600);
    expect(cache.get('k')).toBeNull();
  });

  // ── persistence ─────────────────────────────────────────────────────────

  it('persists to disk and restores into a new instance', async () => {
    const dir = dirs.create();
    const first = new PersistentCache(dir.path);
    first.set('persisted', { n: 1 }, TTL);
    await first.flush();

    const second = new PersistentCache(dir.path);
    await second.init();
    expect(second.get('persisted')).toEqual({ n: 1 });
  });

  it('does not restore entries that expired while the app was closed', async () => {
    const dir = dirs.create();
    const first = new PersistentCache(dir.path);
    first.set('short', 'v', { memoryTtlMs: 10, diskTtlMs: 20 });
    await first.flush();

    vi.advanceTimersByTime(100);

    const second = new PersistentCache(dir.path);
    await second.init();
    expect(second.get('short')).toBeNull();
  });

  it('starts empty when the cache file is corrupt', async () => {
    const dir = dirs.create();
    const first = new PersistentCache(dir.path);
    first.set('k', 'v', TTL);
    await first.flush();

    const fsp = await import('node:fs/promises');
    await fsp.writeFile(`${dir.path}/api-cache-v1.json`, '{ not json', 'utf8');

    const second = new PersistentCache(dir.path);
    await second.init();
    expect(second.get('k')).toBeNull();
    expect(second.stats().entries).toBe(0);
  });

  it('starts empty when the cache file is missing', async () => {
    const cache = new PersistentCache(dirs.create().path);
    await cache.init();
    expect(cache.stats().entries).toBe(0);
  });

  it('clear() empties the cache and persists the empty state', async () => {
    const dir = dirs.create();
    const first = new PersistentCache(dir.path);
    first.set('a', 1, TTL);
    await first.flush();

    first.clear();
    await first.flush();

    const second = new PersistentCache(dir.path);
    await second.init();
    expect(second.stats().entries).toBe(0);
  });

  // ── eviction ────────────────────────────────────────────────────────────

  it('evicts least-recently-used entries when the entry cap is exceeded', () => {
    const cache = newCache({ maxEntries: 2 });
    cache.set('a', 1, TTL);
    cache.set('b', 2, TTL);
    cache.set('c', 3, TTL);

    // 'a' was written first, so it is the least recently used.
    expect(cache.get('a')).toBeNull();
    expect(cache.get('b')).toBe(2);
    expect(cache.get('c')).toBe(3);
    expect(cache.stats().entries).toBe(2);
  });

  it('evicts by recency, so a recently-read entry survives', () => {
    const cache = newCache({ maxEntries: 2 });
    cache.set('a', 1, TTL);
    cache.set('b', 2, TTL);

    // Touch 'a' so 'b' becomes the least recently used.
    expect(cache.get('a')).toBe(1);
    cache.set('c', 3, TTL);

    expect(cache.get('a')).toBe(1);
    expect(cache.get('b')).toBeNull();
    expect(cache.get('c')).toBe(3);
  });

  it('evicts when the byte budget is exceeded', () => {
    // `estimateBytes` is JSON length, so a 10-char string costs 12 bytes once
    // quoted. Three of them are 36 bytes, so a 30-byte budget forces eviction
    // of the least recently used entry on the third write.
    const cache = newCache({ maxEntries: 100, maxBytes: 30 });
    cache.set('a', 'aaaaaaaaaa', TTL);
    cache.set('b', 'bbbbbbbbbb', TTL);
    expect(cache.stats().entries).toBe(2);

    cache.set('c', 'cccccccccc', TTL);

    expect(cache.stats().entries).toBe(2);
    expect(cache.get('a')).toBeNull(); // evicted — least recently used
    expect(cache.get('b')).toBe('bbbbbbbbbb');
    expect(cache.get('c')).toBe('cccccccccc');
  });

  it('never admits a single entry larger than the byte budget', () => {
    const cache = newCache({ maxEntries: 10, maxBytes: 20 });
    cache.set('huge', 'x'.repeat(1_000), TTL);
    expect(cache.get('huge')).toBeNull();
    expect(cache.stats().entries).toBe(0);
  });

  // ── key management ──────────────────────────────────────────────────────

  it('deletes a single key', () => {
    const cache = newCache();
    cache.set('a', 1, TTL);
    cache.set('b', 2, TTL);
    cache.delete('a');
    expect(cache.get('a')).toBeNull();
    expect(cache.get('b')).toBe(2);
  });

  it('deletes every key under a prefix', () => {
    const cache = newCache();
    cache.set('gallery:1', 1, TTL);
    cache.set('gallery:2', 2, TTL);
    cache.set('search:x', 3, TTL);

    cache.deleteByPrefix('gallery:');

    expect(cache.get('gallery:1')).toBeNull();
    expect(cache.get('gallery:2')).toBeNull();
    expect(cache.get('search:x')).toBe(3);
  });

  it('reports whether a key is present and unexpired', () => {
    const cache = newCache();
    cache.set('k', 'v', TTL);
    expect(cache.has('k')).toBe(true);

    vi.advanceTimersByTime(TTL.diskTtlMs + 1);
    expect(cache.has('k')).toBe(false);
  });

  it('reports entry count and approximate bytes', () => {
    const cache = newCache();
    cache.set('a', 'abc', TTL);
    const stats = cache.stats();
    expect(stats.entries).toBe(1);
    expect(stats.bytes).toBeGreaterThan(0);
  });
});

describe('hashCacheKeyPart', () => {
  it('is stable for the same input', () => {
    expect(hashCacheKeyPart('query:foo')).toBe(hashCacheKeyPart('query:foo'));
  });

  it('is scope-sensitive, so different inputs hash differently', () => {
    expect(hashCacheKeyPart('query:foo')).not.toBe(hashCacheKeyPart('query:bar'));
    expect(hashCacheKeyPart('a')).not.toBe(hashCacheKeyPart('b'));
  });

  it('is sensitive to ordering of the same characters', () => {
    expect(hashCacheKeyPart('ab')).not.toBe(hashCacheKeyPart('ba'));
  });

  it('produces a non-empty hexadecimal string', () => {
    expect(hashCacheKeyPart('anything')).toMatch(/^[0-9a-f]+$/);
    expect(hashCacheKeyPart('')).not.toBe('');
  });

  it('handles an empty string without throwing', () => {
    expect(() => hashCacheKeyPart('')).not.toThrow();
  });
});

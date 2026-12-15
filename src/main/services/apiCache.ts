/**
 * Two-tier cache for parsed API results.
 *
 *   Tier 1 — in-memory `Map`, authoritative while the app runs.
 *   Tier 2 — persistent JSON file, reloaded on startup so catalog and detail
 *            pages survive a restart.
 *
 * Design notes that are easy to get wrong and are deliberate:
 *
 *  - **Separate memory and disk TTLs.** An entry can be stale for memory but
 *    still valid on disk; a disk hit promotes it back into memory with a fresh
 *    memory window rather than discarding it.
 *  - **LRU by `accessSeq`, not timestamp.** Two accesses in the same
 *    millisecond would tie on `lastAccessAt`, silently making eviction
 *    non-deterministic. The monotonic counter makes the order total.
 *  - **Writes are debounced and atomic.** Callers never block on disk; the
 *    file is written to a temp path and renamed, so a crash mid-write cannot
 *    leave a truncated cache behind.
 *  - **Eviction is capped by both count and bytes**, and a single entry larger
 *    than the byte budget is never admitted at all.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';

export interface CacheTtl {
  memoryTtlMs: number;
  diskTtlMs: number;
}

export interface CacheStats {
  entries: number;
  bytes: number;
}

interface CacheEntry {
  key: string;
  data: unknown;
  memExpiresAt: number;
  diskExpiresAt: number;
  memoryTtlMs: number;
  diskTtlMs: number;
  lastAccessAt: number;
  /** Monotonic access counter — see class docs. */
  accessSeq: number;
  bytes: number;
}

interface CacheFileEnvelope {
  version: 1;
  entries: CacheEntry[];
}

export const CACHE_FILE_NAME = 'api-cache-v1.json';

const DEFAULT_MAX_ENTRIES = 200;
const DEFAULT_MAX_BYTES = 25 * 1024 * 1024; // 25 MB
const PERSIST_DEBOUNCE_MS = 500;

/** Rough JSON size estimate. Falls back to a conservative constant. */
function estimateBytes(data: unknown): number {
  try {
    return JSON.stringify(data).length;
  } catch {
    return 1024;
  }
}

export interface PersistentCacheOptions {
  maxEntries?: number;
  maxBytes?: number;
}

export class PersistentCache {
  private readonly filePath: string;
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly entries = new Map<string, CacheEntry>();
  private persistTimer: NodeJS.Timeout | null = null;
  private dirty = false;
  private initPromise: Promise<void> | null = null;
  private seqCounter = 0;

  constructor(cacheDir: string, opts: PersistentCacheOptions = {}) {
    this.filePath = path.join(cacheDir, CACHE_FILE_NAME);
    this.maxEntries = opts.maxEntries ?? DEFAULT_MAX_ENTRIES;
    this.maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  }

  /** Load persisted entries. Idempotent — safe to call from many places. */
  async init(): Promise<void> {
    if (!this.initPromise) this.initPromise = this.load();
    return this.initPromise;
  }

  private async load(): Promise<void> {
    try {
      const text = await fsp.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(text) as Partial<CacheFileEnvelope>;
      if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.entries)) return;

      const now = Date.now();
      // Anything past its disk TTL is simply not restored.
      const live = parsed.entries.filter(
        (raw) =>
          raw &&
          typeof raw.key === 'string' &&
          typeof raw.diskExpiresAt === 'number' &&
          now < raw.diskExpiresAt
      );

      // Replay in recency order so eviction starts from the same shape the
      // previous session had.
      live.sort((a, b) => (a.lastAccessAt ?? 0) - (b.lastAccessAt ?? 0));

      for (const raw of live) {
        this.entries.set(raw.key, {
          key: raw.key,
          data: raw.data,
          // A restored entry gets a fresh memory window, capped by disk TTL.
          memExpiresAt: Math.min(raw.diskExpiresAt, now + (raw.memoryTtlMs ?? 0)),
          diskExpiresAt: raw.diskExpiresAt,
          memoryTtlMs: raw.memoryTtlMs ?? 0,
          diskTtlMs: raw.diskTtlMs ?? 0,
          lastAccessAt: typeof raw.lastAccessAt === 'number' ? raw.lastAccessAt : now,
          accessSeq: ++this.seqCounter,
          bytes: typeof raw.bytes === 'number' ? raw.bytes : estimateBytes(raw.data),
        });
      }
      this.evictToCaps();
    } catch {
      // First run, missing file or corrupt cache — start empty.
    }
  }

  /** Read an entry, refreshing its recency and memory window on a disk hit. */
  get<T>(key: string): T | null {
    const entry = this.entries.get(key);
    if (!entry) return null;

    const now = Date.now();
    if (now >= entry.diskExpiresAt) {
      this.entries.delete(key);
      this.schedulePersist();
      return null;
    }

    entry.lastAccessAt = now;
    entry.accessSeq = ++this.seqCounter;

    if (now >= entry.memExpiresAt) {
      entry.memExpiresAt = Math.min(entry.diskExpiresAt, now + entry.memoryTtlMs);
    }

    return entry.data as T;
  }

  set(key: string, data: unknown, ttl: CacheTtl): void {
    const now = Date.now();
    const bytes = estimateBytes(data);
    // An entry that can never fit is not admitted — it would evict everything.
    if (bytes > this.maxBytes) return;

    this.entries.set(key, {
      key,
      data,
      memExpiresAt: Math.min(now + ttl.diskTtlMs, now + ttl.memoryTtlMs),
      diskExpiresAt: now + ttl.diskTtlMs,
      memoryTtlMs: ttl.memoryTtlMs,
      diskTtlMs: ttl.diskTtlMs,
      lastAccessAt: now,
      accessSeq: ++this.seqCounter,
      bytes,
    });

    this.evictToCaps();
    this.schedulePersist();
  }

  has(key: string): boolean {
    const entry = this.entries.get(key);
    return Boolean(entry && Date.now() < entry.diskExpiresAt);
  }

  delete(key: string): void {
    if (this.entries.delete(key)) this.schedulePersist();
  }

  /** Drop a whole family of keys, e.g. everything under `gallery:`. */
  deleteByPrefix(prefix: string): void {
    let removed = false;
    for (const key of [...this.entries.keys()]) {
      if (key.startsWith(prefix)) {
        this.entries.delete(key);
        removed = true;
      }
    }
    if (removed) this.schedulePersist();
  }

  clear(): void {
    this.entries.clear();
    this.schedulePersist(0);
  }

  stats(): CacheStats {
    let bytes = 0;
    for (const entry of this.entries.values()) bytes += entry.bytes;
    return { entries: this.entries.size, bytes };
  }

  /** Evict least-recently-used entries until both caps are satisfied. */
  private evictToCaps(): void {
    if (this.entries.size === 0) return;

    let totalBytes = 0;
    for (const entry of this.entries.values()) totalBytes += entry.bytes;

    if (this.entries.size <= this.maxEntries && totalBytes <= this.maxBytes) return;

    const oldestFirst = [...this.entries.values()].sort((a, b) => a.accessSeq - b.accessSeq);
    for (const entry of oldestFirst) {
      if (this.entries.size <= this.maxEntries && totalBytes <= this.maxBytes) break;
      this.entries.delete(entry.key);
      totalBytes -= entry.bytes;
    }
  }

  private schedulePersist(delayMs = PERSIST_DEBOUNCE_MS): void {
    this.dirty = true;
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.flush().catch(() => {
        // Persistence is best-effort; the in-memory cache stays correct.
      });
    }, delayMs);
    // A pending write must not keep the process alive on its own.
    this.persistTimer.unref?.();
  }

  /** Write pending changes to disk atomically. Safe to call directly. */
  async flush(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    if (!this.dirty) return;
    this.dirty = false;

    const now = Date.now();
    const live = [...this.entries.values()].filter((entry) => now < entry.diskExpiresAt);
    const envelope: CacheFileEnvelope = { version: 1, entries: live };

    await fsp.mkdir(path.dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    await fsp.writeFile(tmpPath, JSON.stringify(envelope), 'utf8');
    await fsp.rename(tmpPath, this.filePath);
  }
}

/**
 * Stable short hash for cache-key fragments (djb2, two variants concatenated).
 *
 * Deliberately not `node:crypto` — this runs on the main thread where pulling
 * in the crypto module for a non-security hash is unnecessary cost. This is
 * *not* a cryptographic hash and must never be used as one.
 */
export function hashCacheKeyPart(input: string): string {
  let h1 = 5381;
  let h2 = 52711;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = ((h1 << 5) + h1 + c) >>> 0;
    h2 = ((h2 << 5) + h2 + c) >>> 0;
  }
  return `${h1.toString(16)}${h2.toString(16)}`;
}

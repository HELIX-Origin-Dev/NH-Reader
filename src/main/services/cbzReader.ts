/**
 * CBZ reader — random-access ZIP reader for the offline comic library.
 *
 * The design goal is **never extract to disk and never load the whole archive
 * into RAM**. Pages are served directly out of the container:
 *
 *  - `readZipIndex` reads only the ZIP End-Of-Central-Directory record and the
 *    central directory table — a few kilobytes regardless of archive size.
 *  - `readCbzEntry` then seeks to a single entry's data and returns it, so the
 *    reader can jump to page N without touching any other page.
 *
 * This is what lets the renderer stream pages over the `nh-local://cbz/…`
 * protocol with random access. **Replacing this with a system archive tool
 * would be a regression**: those extract to disk and spawn a process per
 * operation, losing both random access and streaming.
 *
 * Supports STORE (method 0) and DEFLATE (method 8), which is every method a
 * CBZ produced by this app or by common tools will contain.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const inflateRawAsync = promisify(zlib.inflateRaw);

// ── ZIP structure constants ───────────────────────────────────────────────

const LOCAL_HEADER_SIG = 0x04034b50;
const CENTRAL_HEADER_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;

const LOCAL_HEADER_SIZE = 30;
const CENTRAL_HEADER_SIZE = 46;
const EOCD_MIN_SIZE = 22;
/**
 * Maximum distance from the end of the file at which the EOCD record can start:
 * 22 fixed bytes plus the maximum 65,535-byte archive comment. Scanning only
 * this tail is what keeps index reading O(1) in archive size.
 */
const EOCD_MAX_TAIL = 65_557;

const COMPRESSION_STORE = 0;
const COMPRESSION_DEFLATE = 8;

// ── Types ─────────────────────────────────────────────────────────────────

export interface CbzEntryInfo {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

interface CachedIndex {
  mtimeMs: number;
  size: number;
  entries: CbzEntryInfo[];
}

// ── Helpers ───────────────────────────────────────────────────────────────

/** Extensions treated as readable comic pages. */
const IMAGE_EXT_RE = /\.(webp|jpe?g|png|gif|avif)$/i;

const MIME_BY_EXT: Record<string, string> = {
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
};

export function mimeFromName(name: string): string {
  return MIME_BY_EXT[path.extname(name).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * Natural ordering so page 2 sorts before page 10.
 *
 * Lexicographic sort would order `1, 10, 11, 2, …` and silently scramble a
 * comic. This is load-bearing for correctness, not cosmetic.
 */
export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * True when an entry name is safe to surface.
 *
 * Rejects directory markers, path traversal and macOS resource-fork noise.
 * Note the check is on the *name* only — this reader never writes to disk, so
 * traversal is about not serving a misleading entry rather than escaping a
 * directory, but the rule stays strict so the same logic is safe if that ever
 * changes.
 */
export function isSafeEntryName(name: string): boolean {
  if (!name) return false;
  if (name.endsWith('/')) return false;
  if (name.includes('..')) return false;
  if (name.startsWith('__MACOSX/')) return false;
  return true;
}

// ── Index reading ─────────────────────────────────────────────────────────

/** Bounded FIFO of parsed archive indexes, invalidated by mtime and size. */
const indexCache = new Map<string, CachedIndex>();
const INDEX_CACHE_MAX = 40;

/**
 * Parse the ZIP central directory using async random-access reads.
 *
 * Never reads the whole file: the EOCD tail is scanned, then only the central
 * directory table is fetched.
 */
async function readZipIndex(cbzPath: string): Promise<CbzEntryInfo[]> {
  const stat = await fsp.stat(cbzPath);

  const cached = indexCache.get(cbzPath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.entries;
  }

  const fh = await fsp.open(cbzPath, 'r');
  try {
    const fileSize = stat.size;
    if (fileSize < EOCD_MIN_SIZE) {
      throw new Error('Invalid CBZ archive (too small).');
    }

    // Find the End-Of-Central-Directory record in the file tail.
    const tailLen = Math.min(fileSize, EOCD_MAX_TAIL);
    const tailBuf = Buffer.alloc(tailLen);
    await fh.read(tailBuf, 0, tailLen, fileSize - tailLen);

    let eocdPos = -1;
    for (let i = tailLen - EOCD_MIN_SIZE; i >= 0; i--) {
      if (tailBuf.readUInt32LE(i) === EOCD_SIG) {
        eocdPos = i;
        break;
      }
    }
    if (eocdPos < 0) {
      throw new Error('Invalid CBZ archive (missing ZIP End of Central Directory).');
    }

    const totalEntries = tailBuf.readUInt16LE(eocdPos + 10);
    const cdSize = tailBuf.readUInt32LE(eocdPos + 12);
    const cdOffset = tailBuf.readUInt32LE(eocdPos + 16);

    if (cdOffset + cdSize > fileSize) {
      throw new Error('Corrupted CBZ central directory bounds.');
    }

    const cdBuf = Buffer.alloc(cdSize);
    await fh.read(cdBuf, 0, cdSize, cdOffset);

    const entries: CbzEntryInfo[] = [];
    let pos = 0;

    for (let i = 0; i < totalEntries && pos + CENTRAL_HEADER_SIZE <= cdBuf.length; i++) {
      if (cdBuf.readUInt32LE(pos) !== CENTRAL_HEADER_SIG) break;

      const compressionMethod = cdBuf.readUInt16LE(pos + 10);
      const compressedSize = cdBuf.readUInt32LE(pos + 20);
      const uncompressedSize = cdBuf.readUInt32LE(pos + 24);
      const nameLen = cdBuf.readUInt16LE(pos + 28);
      const extraLen = cdBuf.readUInt16LE(pos + 30);
      const commentLen = cdBuf.readUInt16LE(pos + 32);
      const localHeaderOffset = cdBuf.readUInt32LE(pos + 42);

      const rawName = cdBuf
        .subarray(pos + 46, pos + 46 + nameLen)
        .toString('utf8')
        .replace(/\\/g, '/');
      pos += 46 + nameLen + extraLen + commentLen;

      if (!isSafeEntryName(rawName)) continue;

      entries.push({
        name: rawName,
        compressionMethod,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      });
    }

    if (indexCache.size >= INDEX_CACHE_MAX) {
      const oldest = indexCache.keys().next().value;
      if (oldest !== undefined) indexCache.delete(oldest);
    }
    indexCache.set(cbzPath, { mtimeMs: stat.mtimeMs, size: stat.size, entries });

    return entries;
  } finally {
    await fh.close();
  }
}

// ── Public API ────────────────────────────────────────────────────────────

/**
 * Names of the readable image entries, in natural reading order.
 *
 * Order matters: this is the page sequence, and it must be numeric-aware.
 */
export async function listCbzImageEntries(cbzPath: string): Promise<string[]> {
  const entries = await readZipIndex(cbzPath);
  return entries
    .map((e) => e.name)
    .filter((name) => IMAGE_EXT_RE.test(name))
    .sort(naturalCompare);
}

/** Every entry name in the archive, including non-images. */
export async function listCbzAllEntries(cbzPath: string): Promise<CbzEntryInfo[]> {
  return readZipIndex(cbzPath);
}

/**
 * Read a single entry out of the archive without extracting anything to disk.
 *
 * Supports STORE (0) and DEFLATE (8). Returns `null` when the entry does not
 * exist or its name is unsafe, so a bad request is a miss rather than an error.
 */
export async function readCbzEntry(
  cbzPath: string,
  entryName: string
): Promise<{ data: Buffer; mimeType: string } | null> {
  const normalized = entryName.replace(/\\/g, '/');
  if (!isSafeEntryName(normalized)) return null;

  const entries = await readZipIndex(cbzPath);
  const target = entries.find((e) => e.name === normalized);
  if (!target) return null;

  const fh = await fsp.open(cbzPath, 'r');
  try {
    // The local header's own name/extra lengths can differ from the central
    // directory's, so the data offset must be recomputed from the local header.
    const lfh = Buffer.alloc(LOCAL_HEADER_SIZE);
    await fh.read(lfh, 0, LOCAL_HEADER_SIZE, target.localHeaderOffset);
    if (lfh.readUInt32LE(0) !== LOCAL_HEADER_SIG) {
      throw new Error('Corrupted ZIP local file header.');
    }
    const nameLen = lfh.readUInt16LE(26);
    const extraLen = lfh.readUInt16LE(28);
    const dataOffset = target.localHeaderOffset + LOCAL_HEADER_SIZE + nameLen + extraLen;

    const raw = Buffer.alloc(target.compressedSize);
    await fh.read(raw, 0, target.compressedSize, dataOffset);

    let data: Buffer;
    if (target.compressionMethod === COMPRESSION_STORE) {
      data = raw;
    } else if (target.compressionMethod === COMPRESSION_DEFLATE) {
      data = await inflateRawAsync(raw);
    } else {
      throw new Error(`Unsupported ZIP compression method: ${target.compressionMethod}`);
    }

    return { data, mimeType: mimeFromName(target.name) };
  } finally {
    await fh.close();
  }
}

/**
 * Drop a cached index — call after an archive is rewritten in place, since the
 * mtime/size check alone may not see the change within the same millisecond.
 */
export function invalidateCbzIndex(cbzPath: string): void {
  indexCache.delete(cbzPath);
}

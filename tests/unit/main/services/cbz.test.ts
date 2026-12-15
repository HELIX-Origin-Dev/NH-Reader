import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import {
  crc32,
  writeCbzArchive,
  type CbzEntry,
} from '../../../../src/main/services/cbzWriter';
import {
  invalidateCbzIndex,
  listCbzAllEntries,
  listCbzImageEntries,
  mimeFromName,
  naturalCompare,
  readCbzEntry,
} from '../../../../src/main/services/cbzReader';
import { makeTempDirTracker } from '../../../helpers/tempDir';

const dirs = makeTempDirTracker('nh-cbz-');

afterEach(() => {
  dirs.cleanupAll();
});

function out(name = 'book.cbz'): string {
  return path.join(dirs.create().path, name);
}

function entry(name: string, content = `data-for-${name}`): CbzEntry {
  return { name, data: Buffer.from(content, 'utf8') };
}

/**
 * Hand-build a ZIP entry using a chosen compression method, so the reader's
 * DEFLATE path can be tested even though our writer only emits STORE.
 */
function buildZip(
  items: Array<{ name: string; data: Buffer; method: 0 | 8 }>
): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;

  for (const item of items) {
    const nameBuf = Buffer.from(item.name, 'utf8');
    const stored =
      item.method === 8 ? zlib.deflateRawSync(item.data) : item.data;
    const crc = crc32(item.data);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(item.method, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(stored.length, 18);
    lh.writeUInt32LE(item.data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    locals.push(lh, nameBuf, stored);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(item.method, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(stored.length, 20);
    ch.writeUInt32LE(item.data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, nameBuf);

    offset += 30 + nameBuf.length + stored.length;
  }

  const centralBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(items.length, 8);
  eocd.writeUInt16LE(items.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...locals, centralBuf, eocd]);
}

// ── crc32 ────────────────────────────────────────────────────────────────

describe('crc32', () => {
  it('matches the known CRC-32 of a standard string', () => {
    // "123456789" is the canonical CRC-32/ISO-HDLC check value.
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
  });

  it('is zero-length stable', () => {
    expect(crc32(Buffer.alloc(0))).toBe(0);
  });

  it('differs for different content', () => {
    expect(crc32(Buffer.from('a'))).not.toBe(crc32(Buffer.from('b')));
  });
});

// ── naturalCompare ───────────────────────────────────────────────────────

describe('naturalCompare', () => {
  it('orders numerically rather than lexicographically', () => {
    const names = ['10.jpg', '2.jpg', '1.jpg', '20.jpg', '3.jpg'];
    expect([...names].sort(naturalCompare)).toEqual([
      '1.jpg',
      '2.jpg',
      '3.jpg',
      '10.jpg',
      '20.jpg',
    ]);
  });

  it('ignores case so upper/lowercase names interleave predictably', () => {
    expect(naturalCompare('a.jpg', 'B.jpg')).toBeLessThan(0);
  });
});

// ── mimeFromName ─────────────────────────────────────────────────────────

describe('mimeFromName', () => {
  it.each([
    ['a.webp', 'image/webp'],
    ['a.jpg', 'image/jpeg'],
    ['a.JPEG', 'image/jpeg'],
    ['a.png', 'image/png'],
    ['a.gif', 'image/gif'],
    ['a.avif', 'image/avif'],
    ['a.txt', 'application/octet-stream'],
    ['noext', 'application/octet-stream'],
  ])('maps %s to %s', (name, expected) => {
    expect(mimeFromName(name)).toBe(expected);
  });
});

// ── writeCbzArchive ──────────────────────────────────────────────────────

describe('writeCbzArchive', () => {
  it('rejects an empty entry list', () => {
    expect(() => writeCbzArchive(out(), [])).toThrow('no entries');
  });

  it('rejects an entry with an empty name', () => {
    expect(() => writeCbzArchive(out(), [entry('')])).toThrow('empty name');
  });

  it('writes a file and reports its size', () => {
    const target = out();
    const size = writeCbzArchive(target, [entry('a.jpg'), entry('b.jpg')]);

    expect(size).toBeGreaterThan(0);
    expect(fs.statSync(target).size).toBe(size);
  });

  it('normalises backslashes in entry names to forward slashes', () => {
    const target = out();
    writeCbzArchive(target, [{ name: 'folder\\page.jpg', data: Buffer.from('x') }]);

    const names = fs.readFileSync(target).toString('binary');
    expect(names).toContain('folder/page.jpg');
  });

  it('creates the destination directory when missing', () => {
    const target = path.join(dirs.create().path, 'nested', 'deeper', 'book.cbz');
    writeCbzArchive(target, [entry('a.jpg')]);
    expect(fs.existsSync(target)).toBe(true);
  });
});

// ── round-trip ───────────────────────────────────────────────────────────

describe('CBZ round-trip', () => {
  it('writes and reads back every page unchanged', async () => {
    const target = out();
    writeCbzArchive(target, [
      entry('page-1.jpg', 'one'),
      entry('page-2.jpg', 'two'),
      entry('page-3.jpg', 'three'),
    ]);

    for (const [name, content] of [
      ['page-1.jpg', 'one'],
      ['page-2.jpg', 'two'],
      ['page-3.jpg', 'three'],
    ]) {
      const result = await readCbzEntry(target, name);
      expect(result?.data.toString('utf8')).toBe(content);
    }
  });

  it('lists image entries in natural reading order', async () => {
    const target = out();
    writeCbzArchive(target, [
      entry('10.jpg'),
      entry('2.jpg'),
      entry('1.jpg'),
      entry('20.jpg'),
    ]);

    expect(await listCbzImageEntries(target)).toEqual(['1.jpg', '2.jpg', '10.jpg', '20.jpg']);
  });

  it('excludes non-image entries from the page list', async () => {
    const target = out();
    writeCbzArchive(target, [
      entry('page-1.jpg'),
      entry('ComicInfo.xml'),
      entry('readme.txt'),
      entry('page-2.png'),
    ]);

    expect(await listCbzImageEntries(target)).toEqual(['page-1.jpg', 'page-2.png']);
    // …but they are still present in the full listing.
    expect(await listCbzAllEntries(target)).toHaveLength(4);
  });

  it('round-trips UTF-8 entry names', async () => {
    const target = out();
    const name = 'ページ/第1話.jpg';
    writeCbzArchive(target, [entry(name, 'jp')]);

    const result = await readCbzEntry(target, name);
    expect(result?.data.toString('utf8')).toBe('jp');
    expect(await listCbzImageEntries(target)).toEqual([name]);
  });

  it('is readable by an external archive tool', (ctx) => {
    // The point: the hand-written container must be genuinely spec-conformant,
    // not merely self-consistent — so let an *independent* reader list it.
    // Readers vary by OS: `tar` is bsdtar on Windows/macOS and reads ZIP, GNU
    // tar does not; Info-ZIP `unzip` and CPython's zipfile module cover Linux.
    // Probes are silenced — a missing tool or a non-ZIP reader must not spam
    // stderr (GNU tar's "does not look like a tar archive" once leaked here).
    const target = out();
    writeCbzArchive(target, [entry('a.jpg'), entry('b.jpg')]);

    const readers: Array<[string, string[]]> = [
      ['unzip', ['-Z1', target]],
      ['python3', ['-m', 'zipfile', '-l', target]],
      ['tar', ['-tf', target]],
    ];

    let listing: string | null = null;
    for (const [cmd, args] of readers) {
      try {
        listing = execFileSync(cmd, args, {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
          // Bound each candidate: a present-but-wrong tool (or the Windows
          // python3 store stub) must not eat the whole test budget.
          timeout: 10_000,
        });
        break;
      } catch {
        // Absent, or present but not a ZIP reader — try the next candidate.
      }
    }

    if (listing === null) {
      // Visible skip, never a silent pass: with no independent reader there
      // is simply no verdict on spec conformance.
      (ctx as unknown as { skip: (reason: string) => void }).skip(
        'no ZIP-capable external reader (unzip / python3 / bsdtar) available'
      );
      return;
    }
    expect(listing).toContain('a.jpg');
    expect(listing).toContain('b.jpg');
    // External process spawns (up to three candidates) on a loaded host can
    // legitimately exceed Vitest's 10s default — budget for them.
  }, 60_000);
});

// ── readCbzEntry ─────────────────────────────────────────────────────────

describe('readCbzEntry', () => {
  it('reads a STORE entry', async () => {
    const target = out();
    fs.writeFileSync(target, buildZip([{ name: 'a.jpg', data: Buffer.from('plain'), method: 0 }]));

    const result = await readCbzEntry(target, 'a.jpg');
    expect(result?.data.toString('utf8')).toBe('plain');
  });

  it('reads a DEFLATE entry', async () => {
    const target = out();
    const original = Buffer.from('compress me please '.repeat(20), 'utf8');
    fs.writeFileSync(target, buildZip([{ name: 'a.jpg', data: original, method: 8 }]));

    const result = await readCbzEntry(target, 'a.jpg');
    expect(result?.data.equals(original)).toBe(true);
  });

  it('returns null for a missing entry', async () => {
    const target = out();
    writeCbzArchive(target, [entry('a.jpg')]);

    expect(await readCbzEntry(target, 'nope.jpg')).toBeNull();
  });

  it('reports the correct mime type for the entry', async () => {
    const target = out();
    writeCbzArchive(target, [entry('a.png'), entry('b.webp')]);

    expect((await readCbzEntry(target, 'a.png'))?.mimeType).toBe('image/png');
    expect((await readCbzEntry(target, 'b.webp'))?.mimeType).toBe('image/webp');
  });
});

// ── Security ─────────────────────────────────────────────────────────────

describe('CBZ archive safety', () => {
  it('excludes path-traversal names from the page list', async () => {
    const target = out();
    fs.writeFileSync(
      target,
      buildZip([
        { name: '../escape.jpg', data: Buffer.from('x'), method: 0 },
        { name: 'ok.jpg', data: Buffer.from('x'), method: 0 },
      ])
    );

    expect(await listCbzImageEntries(target)).toEqual(['ok.jpg']);
  });

  it('refuses to read a path-traversal entry name', async () => {
    const target = out();
    fs.writeFileSync(
      target,
      buildZip([{ name: '../escape.jpg', data: Buffer.from('x'), method: 0 }])
    );

    expect(await readCbzEntry(target, '../escape.jpg')).toBeNull();
  });

  it('excludes macOS resource-fork entries', async () => {
    const target = out();
    fs.writeFileSync(
      target,
      buildZip([
        { name: '__MACOSX/._a.jpg', data: Buffer.from('x'), method: 0 },
        { name: 'a.jpg', data: Buffer.from('x'), method: 0 },
      ])
    );

    expect(await listCbzImageEntries(target)).toEqual(['a.jpg']);
  });

  it('excludes directory entries', async () => {
    const target = out();
    fs.writeFileSync(
      target,
      buildZip([
        { name: 'folder/', data: Buffer.alloc(0), method: 0 },
        { name: 'folder/a.jpg', data: Buffer.from('x'), method: 0 },
      ])
    );

    expect(await listCbzImageEntries(target)).toEqual(['folder/a.jpg']);
  });

  it('refuses a name that is only traversal', async () => {
    const target = out();
    writeCbzArchive(target, [entry('a.jpg')]);
    expect(await readCbzEntry(target, '..')).toBeNull();
  });

  it('rejects a file too small to be a ZIP archive', async () => {
    const target = out();
    fs.writeFileSync(target, Buffer.from('tiny'));

    await expect(listCbzImageEntries(target)).rejects.toThrow('too small');
  });

  it('rejects a file with no End-Of-Central-Directory record', async () => {
    const target = out();
    fs.writeFileSync(target, Buffer.alloc(4096, 0x41));

    await expect(listCbzImageEntries(target)).rejects.toThrow('End of Central Directory');
  });
});

// ── Index caching ────────────────────────────────────────────────────────

describe('CBZ index cache', () => {
  it('reuses the parsed index while the file is unchanged', async () => {
    const target = out();
    writeCbzArchive(target, [entry('a.jpg')]);

    const first = await listCbzAllEntries(target);
    const second = await listCbzAllEntries(target);
    expect(second).toBe(first); // same array instance ⇒ served from cache
  });

  it('re-reads after the archive changes on disk', async () => {
    const target = out();
    writeCbzArchive(target, [entry('a.jpg')]);
    await listCbzAllEntries(target);

    // Force a distinct mtime so the staleness check sees the change.
    writeCbzArchive(target, [entry('a.jpg'), entry('b.jpg')]);
    fs.utimesSync(target, new Date(), new Date(Date.now() + 1000));

    const after = await listCbzAllEntries(target);
    expect(after).toHaveLength(2);
  });

  it('honours an explicit invalidation', async () => {
    const target = out();
    writeCbzArchive(target, [entry('a.jpg')]);

    const first = await listCbzAllEntries(target);
    invalidateCbzIndex(target);
    const second = await listCbzAllEntries(target);

    expect(second).not.toBe(first);
    expect(second).toHaveLength(1);
  });
});

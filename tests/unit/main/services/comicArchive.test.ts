import { describe, expect, it } from 'vitest';

import {
  ComicArchiveService,
  DEFAULT_ARCHIVE_LIMITS,
} from '../../../../src/main/services/archive/comicArchive';
import {
  ArchiveTooLargeError,
  NoArchiverAvailableError,
  UnsafeEntryError,
  UnsupportedFormatError,
  type BoundArchiver,
} from '../../../../src/main/services/archive/types';
import { makeFakeArchiver } from '../../../helpers/archiveFakes';

function makeService(archivers: BoundArchiver[], limits?: { maxListEntries?: number }) {
  return new ComicArchiveService({
    resolveArchivers: () => Promise.resolve(archivers),
    limits,
  });
}

// ── Format routing ────────────────────────────────────────────────────────

describe('ComicArchiveService.formatFor', () => {
  it('maps extensions to container formats, case-insensitively', () => {
    expect(ComicArchiveService.formatFor('D:\\a.cbr')).toBe('rar');
    expect(ComicArchiveService.formatFor('D:\\A.CBR')).toBe('rar');
    expect(ComicArchiveService.formatFor('/x/b.cb7')).toBe('sevenzip');
    expect(ComicArchiveService.formatFor('/x/b.Cb7')).toBe('sevenzip');
  });

  it('refuses CBZ — the custom streaming reader owns it', () => {
    expect(() => ComicArchiveService.formatFor('/x/b.cbz')).toThrow(UnsupportedFormatError);
    expect(() => ComicArchiveService.formatFor('/x/b.zip')).toThrow(UnsupportedFormatError);
  });
});

// ── Tier selection ────────────────────────────────────────────────────────

describe('ComicArchiveService — tool selection', () => {
  it('routes each format to a tool that covers it', async () => {
    const rarTool = makeFakeArchiver({ toolId: 'winrar', formats: ['rar'] });
    const sevenZip = makeFakeArchiver({ toolId: '7z', formats: ['rar', 'sevenzip'] });
    const service = makeService([rarTool, sevenZip]);

    expect((await service.selectArchiver('a.cbr')).info.toolId).toBe('winrar');
    expect((await service.selectArchiver('a.cb7')).info.toolId).toBe('7z');
  });

  it('falls through to the system floor when nothing better exists', async () => {
    const floor = makeFakeArchiver({ toolId: 'bsdtar', tier: 'system', formats: ['rar'] });
    const service = makeService([floor]);

    expect((await service.selectArchiver('a.cbr')).info.tier).toBe('system');
  });

  it('fails clearly when no tool covers the format', async () => {
    const sevenZipAlone = makeFakeArchiver({ toolId: '7za', formats: ['sevenzip'] });
    const service = makeService([sevenZipAlone]);

    // 7za cannot do RAR — silent empty results would hide this forever.
    await expect(service.selectArchiver('a.cbr')).rejects.toThrow(NoArchiverAvailableError);
  });

  it('reports the tool that would serve a file', async () => {
    const sevenZip = makeFakeArchiver({ toolId: '7z', formats: ['rar', 'sevenzip'] });
    const service = makeService([sevenZip]);

    expect(await service.toolFor('a.cb7')).toEqual({
      toolId: '7z',
      tier: 'installed',
      executablePath: '/fake/tool',
    });
    expect(await service.toolFor('a.cbz')).toBeNull();
  });

  it('probes for archivers only once', async () => {
    let probes = 0;
    const sevenZip = makeFakeArchiver({ formats: ['rar', 'sevenzip'] });
    const service = new ComicArchiveService({
      resolveArchivers: () => {
        probes += 1;
        return Promise.resolve([sevenZip]);
      },
    });

    await service.selectArchiver('a.cbr');
    await service.selectArchiver('b.cb7');
    expect(probes).toBe(1);
  });
});

// ── Listing ───────────────────────────────────────────────────────────────

describe('ComicArchiveService — listing pages', () => {
  const entries = [
    { path: 'pages/10.jpg', size: 10, isDirectory: false },
    { path: 'pages/2.jpg', size: 10, isDirectory: false },
    { path: 'notes.txt', size: 5, isDirectory: false },
    { path: 'extras', size: 0, isDirectory: true },
    { path: '__MACOSX/pages/1.jpg', size: 1, isDirectory: false },
    { path: '../evil.jpg', size: 1, isDirectory: false },
    { path: 'pages/1.jpg', size: 10, isDirectory: false },
  ];

  it('returns safe image pages in natural reading order', async () => {
    const tool = makeFakeArchiver({ formats: ['rar'], entries });
    const service = makeService([tool]);

    expect(await service.listComicImages('a.cbr')).toEqual([
      'pages/1.jpg',
      'pages/2.jpg',
      'pages/10.jpg',
    ]);
  });

  it('caps entry counts against decompression bombs', async () => {
    const tool = makeFakeArchiver({
      formats: ['rar'],
      entries: Array.from({ length: 5 }, (_, i) => ({
        path: `${i}.jpg`,
        size: 1,
        isDirectory: false,
      })),
    });
    const service = makeService([tool], { maxListEntries: 2 });

    await expect(service.listComicImages('a.cbr')).rejects.toThrow(ArchiveTooLargeError);
  });
});

// ── Extraction ────────────────────────────────────────────────────────────

describe('ComicArchiveService — reading pages', () => {
  it('returns the entry bytes and passes the byte cap to the tool', async () => {
    const tool = makeFakeArchiver({ formats: ['rar'], extractData: Buffer.from('jpeg-bytes') });
    const service = makeService([tool]);

    const data = await service.readComicEntry('a.cbr', 'pages/1.jpg');

    expect(data.toString('utf8')).toBe('jpeg-bytes');
    expect(tool.extractCalls).toEqual([
      {
        archivePath: 'a.cbr',
        entryPath: 'pages/1.jpg',
        maxBytes: DEFAULT_ARCHIVE_LIMITS.maxEntryBytes,
      },
    ]);
  });

  it('rejects traversal entries before any tool sees them', async () => {
    const tool = makeFakeArchiver({ formats: ['rar'] });
    const service = makeService([tool]);

    for (const evil of ['../evil.jpg', '..\\evil.jpg', 'a/../../b.jpg', 'C:\\evil.jpg', '/etc/passwd']) {
      await expect(service.readComicEntry('a.cbr', evil)).rejects.toThrow(UnsafeEntryError);
    }
    expect(tool.extractCalls).toHaveLength(0);
  });

  it('refuses extraction from unsupported containers', async () => {
    const service = makeService([]);
    await expect(service.readComicEntry('a.cbz', '1.jpg')).rejects.toThrow(
      UnsupportedFormatError
    );
  });
});

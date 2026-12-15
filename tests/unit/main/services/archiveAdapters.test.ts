import { describe, expect, it } from 'vitest';

import {
  createBundledSevenZipAdapter,
  createSevenZipAdapter,
  createSevenZipAloneAdapter,
  parseSevenZipListing,
} from '../../../../src/main/services/archive/adapters/sevenZip';
import { parseBareNameListing } from '../../../../src/main/services/archive/adapters/shared';
import { createWinRarAdapter } from '../../../../src/main/services/archive/adapters/winrar';
import { createBsdtarAdapter } from '../../../../src/main/services/archive/adapters/bsdtar';
import { makeFakeRunner } from '../../../helpers/archiveFakes';

// ── 7z listing parser ─────────────────────────────────────────────────────

// Shape verified against real `7z l -slt` output (7-Zip 26.06): banner noise,
// then a block describing the ARCHIVE ITSELF (it has `Path =` too!), a
// `----------` marker, then entry blocks separated by blank lines.
const SLT_SAMPLE = [
  '7-Zip 26.06 (x64) : Copyright (C) 1999-2026 Igor Pavlov',
  '',
  'Listing archive: book.cb7',
  '',
  '--',
  'Path = book.cb7',
  'Type = 7z',
  'Physical Size = 1095',
  '',
  '----------',
  'Path = pages/01.jpg',
  'Folder = -',
  'Size = 66',
  'Packed Size = 65',
  '',
  'Path = pages/02.jpg',
  'Folder = -',
  'Size = 1358',
  '',
  'Path = extras',
  'Folder = +',
  'Size = 0',
  '',
].join('\n');

describe('parseSevenZipListing', () => {
  it('parses entries with sizes and directory flags', () => {
    const entries = parseSevenZipListing(SLT_SAMPLE);

    expect(entries).toHaveLength(3);
    expect(entries[0]).toEqual({ path: 'pages/01.jpg', size: 66, isDirectory: false });
    expect(entries[1]).toEqual({ path: 'pages/02.jpg', size: 1358, isDirectory: false });
    expect(entries[2]).toEqual({ path: 'extras', size: 0, isDirectory: true });
  });

  it('never mistakes the archive header block for an entry', () => {
    // The header block has `Path = book.cb7` — counting it would make every
    // archive appear to contain a phantom first page.
    const entries = parseSevenZipListing(SLT_SAMPLE);
    expect(entries.map((e) => e.path)).not.toContain('book.cb7');
  });

  it('still excludes the archive block when the marker is missing', () => {
    const noMarker = [
      'Path = book.cb7',
      'Type = 7z',
      'Physical Size = 10',
      '',
      'Path = a.jpg',
      'Folder = -',
      'Size = 5',
      '',
    ].join('\n');

    expect(parseSevenZipListing(noMarker).map((e) => e.path)).toEqual(['a.jpg']);
  });

  it('handles values containing the separator', () => {
    const odd = [
      '----------',
      'Path = weird = name.jpg',
      'Folder = -',
      'Size = 3',
      '',
    ].join('\n');

    expect(parseSevenZipListing(odd)[0].path).toBe('weird = name.jpg');
  });

  it('returns an empty list for empty output', () => {
    expect(parseSevenZipListing('')).toEqual([]);
  });
});

// ── 7z command construction ───────────────────────────────────────────────

describe('sevenZip adapter commands', () => {
  it('lists with silent flags and an explicit switch terminator', () => {
    const runner = makeFakeRunner(() => '');
    const archiver = createSevenZipAdapter().bind('C:\\tools\\7z.exe', runner);
    void archiver.list('D:\\comics\\book.cb7');

    expect(runner.calls[0].args).toEqual([
      'l', '-slt', '-bd', '-bsp0', '-y', '--', 'D:\\comics\\book.cb7',
    ]);
  });

  it('extracts through stdout with the byte cap passed to the runner', () => {
    const runner = makeFakeRunner(() => ({ stdout: Buffer.from('page-bytes'), stderr: '' }));
    const archiver = createSevenZipAdapter().bind('/usr/bin/7z', runner);
    void archiver.extract('/comics/book.cb7', 'pages/01.jpg', { maxBytes: 1024 });

    const call = runner.calls[0];
    expect(call.args).toEqual([
      'x', '-so', '-bd', '-bsp0', '-y', '--', '/comics/book.cb7', 'pages/01.jpg',
    ]);
    expect(call.options?.maxStdoutBytes).toBe(1024);
  });
});

describe('sevenZip variant coverage (the CBR trap)', () => {
  it('full 7z covers RAR and 7z', () => {
    expect(createSevenZipAdapter().formats).toEqual(['rar', 'sevenzip']);
  });

  it('7za alone never claims RAR — it has no plugin codecs', () => {
    // Claiming RAR here would make CBR silently unusable on machines that
    // only have the standalone tool.
    expect(createSevenZipAloneAdapter().formats).toEqual(['sevenzip']);
  });

  it('bundled variant searches its own directory first', () => {
    const adapter = createBundledSevenZipAdapter('D:\\app\\archiver');
    expect(adapter.tier).toBe('bundled');
    expect(adapter.searchDirs).toEqual(['D:\\app\\archiver']);
    expect(adapter.formats).toEqual(['rar', 'sevenzip']);
  });
});

// ── bare-name tools ───────────────────────────────────────────────────────

describe('bareNameListing parsing', () => {
  it('parses one name per line and flags directories', () => {
    expect(parseBareNameListing('a.jpg\r\npages/\r\nb.jpg\r\n')).toEqual([
      { path: 'a.jpg', size: 0, isDirectory: false },
      { path: 'pages/', size: 0, isDirectory: true },
      { path: 'b.jpg', size: 0, isDirectory: false },
    ]);
  });
});

describe('winrar adapter commands', () => {
  it('lists bare names with dialogs disabled', () => {
    const runner = makeFakeRunner(() => '');
    createWinRarAdapter().bind('C:\\WinRAR\\UnRAR.exe', runner).list('D:\\a.cbr');
    expect(runner.calls[0].args).toEqual(['lb', '-inul', 'D:\\a.cbr']);
  });

  it('extracts to stdout with password prompts disabled', () => {
    const runner = makeFakeRunner(() => '');
    createWinRarAdapter()
      .bind('C:\\WinRAR\\UnRAR.exe', runner)
      .extract('D:\\a.cbr', 'p/1.jpg', { maxBytes: 9 });
    expect(runner.calls[0].args).toEqual(['p', '-inul', '-p-', 'D:\\a.cbr', 'p/1.jpg']);
    expect(runner.calls[0].options?.maxStdoutBytes).toBe(9);
  });

  it('covers RAR only', () => {
    expect(createWinRarAdapter().formats).toEqual(['rar']);
  });
});

describe('bsdtar adapter', () => {
  it('accepts bsdtar/libarchive in verify', async () => {
    const adapter = createBsdtarAdapter();
    const ok = makeFakeRunner(() => 'bsdtar 3.7.7 - libarchive');
    await expect(adapter.verify?.(ok, '/usr/bin/tar')).resolves.toBe(true);
  });

  it('declines GNU tar — same name, no RAR support', async () => {
    const adapter = createBsdtarAdapter();
    const gnu = makeFakeRunner(() => 'tar (GNU tar) 1.35');
    await expect(adapter.verify?.(gnu, '/usr/bin/tar')).resolves.toBe(false);
  });

  it('declines tools that fail to answer', async () => {
    const adapter = createBsdtarAdapter();
    const broken = makeFakeRunner(() => {
      throw new Error('spawn failed');
    });
    await expect(adapter.verify?.(broken, '/usr/bin/tar')).resolves.toBe(false);
  });

  it('streams extraction via -xOf', () => {
    const runner = makeFakeRunner(() => '');
    createBsdtarAdapter().bind('/usr/bin/tar', runner).extract('D:\\a.cbr', '1.jpg');
    expect(runner.calls[0].args).toEqual(['-xOf', 'D:\\a.cbr', '1.jpg']);
  });

  it('covers RAR as a best-effort floor, never 7z', () => {
    expect(createBsdtarAdapter().formats).toEqual(['rar']);
    expect(createBsdtarAdapter().tier).toBe('system');
  });
});

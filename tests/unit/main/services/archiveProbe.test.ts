import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { probeArchivers } from '../../../../src/main/services/archive/probe';
import { createBsdtarAdapter } from '../../../../src/main/services/archive/adapters/bsdtar';
import { createSevenZipAdapter } from '../../../../src/main/services/archive/adapters/sevenZip';
import { createWinRarAdapter } from '../../../../src/main/services/archive/adapters/winrar';
import { makeFakeRunner } from '../../../helpers/archiveFakes';

const silentRunner = makeFakeRunner(() => 'bsdtar 3.7.7');

function existsIn(...paths: string[]) {
  const set = new Set(paths.map((p) => p.toLowerCase()));
  return (candidate: string) => set.has(candidate.toLowerCase());
}

describe('probeArchivers', () => {
  it('finds tools through extra dirs and PATH', async () => {
    const sevenZipPath = path.join('D:\\tools', '7z.exe');
    const tarPath = path.join('/usr', 'bin', 'tar');

    const found = await probeArchivers(silentRunner, {
      adapters: [createSevenZipAdapter(), createBsdtarAdapter()],
      extraDirs: ['D:\\tools'],
      pathEnv: ['/usr/bin', '/usr/lib'].join(path.delimiter),
      exists: existsIn(sevenZipPath, tarPath),
    });

    expect(found.map((a) => a.info.toolId)).toEqual(['7z', 'bsdtar']);
    expect(found[0].info.executablePath).toBe(sevenZipPath);
  });

  it('returns an empty list when nothing is installed', async () => {
    const found = await probeArchivers(silentRunner, {
      adapters: [createSevenZipAdapter(), createWinRarAdapter(), createBsdtarAdapter()],
      pathEnv: '',
      exists: () => false,
    });
    expect(found).toEqual([]);
  });

  it('binds only the first spelling an adapter finds', async () => {
    const runner = makeFakeRunner(() => '');
    const found = await probeArchivers(runner, {
      adapters: [createSevenZipAdapter()],
      extraDirs: ['D:\\tools'],
      pathEnv: '',
      exists: existsIn(
        path.join('D:\\tools', '7z.exe'),
        path.join('D:\\tools', '7z'),
        path.join('D:\\tools', '7zz')
      ),
    });

    expect(found).toHaveLength(1);
    expect(found[0].info.executablePath).toBe(path.join('D:\\tools', '7z.exe'));
  });

  it('skips a same-named tool that fails verification (GNU tar)', async () => {
    // `tar` exists everywhere; verify is what tells bsdtar apart from GNU tar.
    const gnuRunner = makeFakeRunner(() => 'tar (GNU tar) 1.35');
    const tarPath = path.join('/usr', 'bin', 'tar');

    const found = await probeArchivers(gnuRunner, {
      adapters: [createBsdtarAdapter()],
      pathEnv: ['/usr/bin'].join(path.delimiter),
      exists: existsIn(tarPath),
    });

    expect(found).toEqual([]);
  });

  it('ranks by tier first: installed tools beat the system floor', async () => {
    const sevenZipPath = path.join('D:\\tools', '7z.exe');
    const tarPath = path.join('C:\\Windows\\System32', 'tar.exe');

    const found = await probeArchivers(makeFakeRunner(() => 'bsdtar'), {
      adapters: [createBsdtarAdapter(), createSevenZipAdapter()],
      extraDirs: ['D:\\tools', 'C:\\Windows\\System32'],
      pathEnv: '',
      exists: existsIn(sevenZipPath, tarPath),
    });

    // Declared bsdtar-first, but capability/tier ranking must promote 7z.
    expect(found.map((a) => a.info.toolId)).toEqual(['7z', 'bsdtar']);
  });

  it('ranks by format coverage within a tier', async () => {
    const winrarPath = path.join('D:\\tools', 'UnRAR.exe');
    const sevenZipPath = path.join('D:\\tools', '7z.exe');

    const found = await probeArchivers(makeFakeRunner(() => ''), {
      adapters: [createWinRarAdapter(), createSevenZipAdapter()],
      extraDirs: ['D:\\tools'],
      pathEnv: '',
      exists: existsIn(winrarPath, sevenZipPath),
    });

    // Both installed; 7z covers rar+7z, winrar only rar — 7z ranks first.
    expect(found.map((a) => a.info.toolId)).toEqual(['7z', 'winrar']);
  });

  it('prefers an adapter searchDir over global dirs (bundled tools)', async () => {
    const bundledPath = path.join('D:\\app\\archiver', '7z.exe');
    const systemSevenZip = path.join('D:\\tools', '7z.exe');

    const { createBundledSevenZipAdapter } = await import(
      '../../../../src/main/services/archive/adapters/sevenZip'
    );

    const found = await probeArchivers(makeFakeRunner(() => ''), {
      adapters: [createBundledSevenZipAdapter('D:\\app\\archiver')],
      extraDirs: ['D:\\tools'],
      pathEnv: '',
      exists: existsIn(bundledPath, systemSevenZip),
    });

    expect(found).toHaveLength(1);
    expect(found[0].info.executablePath).toBe(bundledPath);
    expect(found[0].info.tier).toBe('bundled');
  });
});

/**
 * 7-Zip family adapter — `7z` (full, plugin codecs) and `7za` ("Alone").
 *
 * The variant distinction is load-bearing: **CBR is RAR**, and 7za's format
 * set is just 7z/xz/lzma/zip/gzip/bzip2/tar — no plugins — so 7za cannot
 * serve CBR at all. Only the full `7z` with its codec DLLs can. That is the
 * difference between "CBR works" and "CBR silently unavailable" on any
 * machine that only has the standalone tool. (HANDOFF §3.5 tier 2.)
 *
 * CLI shapes, silent throughout (`-bd` no progress banner, `-y` assume yes,
 * `--` end of switches):
 *   list:    7z l -slt -bd -bsp0 -y -- <archive>
 *   extract: 7z x -so  -bd -bsp0 -y -- <archive> <entry>
 *
 * Extraction streams through stdout (`-so`) — no temp file, preserving the
 * custom-ZIP reader's no-disk principle wherever the tool allows it.
 */
import type {
  ArchiveEntry,
  ArchiveFormat,
  ArchiverAdapter,
  ArchiverTier,
  BoundArchiver,
  CommandRunner,
} from '../types';

/** Pinned bundled 7-Zip version staged by scripts/build/package.mjs
 *  (SEVENZIP_PIN) into resources/bin/. Keep the two in sync. */
export const BUNDLED_SEVENZIP_VERSION = '26.06';

/**
 * Parse `7z l -slt` output (format verified against 7-Zip 26.06).
 *
 * `-slt` emits `Key = Value` blocks separated by blank lines: first a block
 * describing the **archive itself** — which also has `Path =` — then the
 * entries after a `----------` marker. Parsing must start after that marker;
 * listing the archive as its own first entry is the classic bug here.
 */
export function parseSevenZipListing(stdout: string): ArchiveEntry[] {
  const lines = stdout.split(/\r?\n/);

  const markerIndex = lines.findIndex((line) => /^-{4,}\s*$/.test(line));
  const body = markerIndex === -1 ? lines : lines.slice(markerIndex + 1);

  const entries: ArchiveEntry[] = [];
  let block: Record<string, string> = {};

  const flush = (): void => {
    // Without a marker, the archive-header block (has `Type`, no `Folder`)
    // would be mistaken for an entry — exclude it explicitly.
    if (block.Path !== undefined && (block.Folder !== undefined || block.Type === undefined)) {
      entries.push({
        path: block.Path,
        size: Number(block.Size ?? 0) || 0,
        isDirectory: block.Folder === '+',
      });
    }
    block = {};
  };

  for (const line of body) {
    if (line.trim() === '') {
      flush();
      continue;
    }
    const sep = line.indexOf(' = ');
    if (sep > 0) block[line.slice(0, sep)] = line.slice(sep + 3);
  }
  flush();

  return entries;
}

function bindSevenZip(
  id: string,
  tier: ArchiverTier,
  formats: readonly ArchiveFormat[],
  executablePath: string,
  runner: CommandRunner
): BoundArchiver {
  return {
    info: { toolId: id, tier, executablePath },
    formats,

    async list(archivePath) {
      const res = await runner(executablePath, [
        'l', '-slt', '-bd', '-bsp0', '-y', '--', archivePath,
      ]);
      return parseSevenZipListing(res.stdout.toString('utf8'));
    },

    async extract(archivePath, entryPath, options) {
      const res = await runner(
        executablePath,
        ['x', '-so', '-bd', '-bsp0', '-y', '--', archivePath, entryPath],
        { maxStdoutBytes: options?.maxBytes }
      );
      return res.stdout;
    },
  };
}

/** Full 7-Zip: plugin codecs, so RAR (CBR) works. Preferred tier-1 tool. */
export function createSevenZipAdapter(): ArchiverAdapter {
  return {
    id: '7z',
    tier: 'installed',
    formats: ['rar', 'sevenzip'],
    executables: ['7z.exe', '7z', '7zz'],
    bind: (executablePath, runner) =>
      bindSevenZip('7z', 'installed', ['rar', 'sevenzip'], executablePath, runner),
  };
}

/**
 * 7-Zip Alone (`7za`): **no plugin support** — 7z/zip/xz/lzma/gz/bz2/tar
 * only. Declared for `sevenzip` (CB7) alone; claiming RAR here would make
 * CBR fail in a way nobody could diagnose.
 */
export function createSevenZipAloneAdapter(): ArchiverAdapter {
  return {
    id: '7za',
    tier: 'installed',
    formats: ['sevenzip'],
    executables: ['7za.exe', '7za'],
    bind: (executablePath, runner) =>
      bindSevenZip('7za', 'installed', ['sevenzip'], executablePath, runner),
  };
}

/**
 * Tier 1 (org standard) — the app's own bundled official 7-Zip set
 * (7z.exe + 7z.dll staged into resources/bin/ at packaging). Guaranteed
 * extraction on a bare machine; the DLLs matter (see the `7za` note
 * above). This is the ONLY 7-Zip tier the default registry probes.
 */
export function createBundledSevenZipAdapter(bundledDir: string): ArchiverAdapter {
  return {
    id: '7z-bundled',
    tier: 'bundled',
    formats: ['rar', 'sevenzip'],
    executables: ['7z.exe', '7z', '7zz'],
    searchDirs: [bundledDir],
    bind: (executablePath, runner) =>
      bindSevenZip('7z-bundled', 'bundled', ['rar', 'sevenzip'], executablePath, runner),
  };
}

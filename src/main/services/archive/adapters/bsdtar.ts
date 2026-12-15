/**
 * System `tar` adapter — the tier-3 floor.
 *
 * On Windows (10+) and macOS, `tar` is **bsdtar** (libarchive), which reads
 * classic RAR (RAR4) — the bulk of real CBR files — and so can serve as the
 * last-resort CBR reader. It cannot read 7z at all.
 *
 * On Linux, `tar` is usually **GNU tar**, which reads neither. Same command
 * name, entirely different capability — hence `verify`: it runs
 * `tar --version` and accepts only bsdtar/libarchive. Capability detection,
 * not OS detection.
 *
 * RAR5 coverage in libarchive varies by build, so this tier is best-effort by
 * design: it is only reached when no installed tool exists, and failures
 * surface clearly rather than as empty pages.
 *
 * No silent flags — bsdtar has no dialogs. Extraction streams via `-xOf`.
 */
import type { ArchiverAdapter, BoundArchiver, CommandRunner } from '../types';
import { bindBareNameArchiver } from './shared';

function bindBsdtar(executablePath: string, runner: CommandRunner): BoundArchiver {
  return bindBareNameArchiver(
    {
      id: 'bsdtar',
      tier: 'system',
      formats: ['rar'],
      executablePath,
      listArgs: (archivePath) => ['-tf', archivePath],
      extractArgs: (archivePath, entryPath) => ['-xOf', archivePath, entryPath],
    },
    runner
  );
}

export function createBsdtarAdapter(): ArchiverAdapter {
  return {
    id: 'bsdtar',
    tier: 'system',
    formats: ['rar'],
    executables: ['tar.exe', 'tar'],
    async verify(runner, executablePath) {
      try {
        const res = await runner(executablePath, ['--version'], { timeoutMs: 10_000 });
        const banner = `${res.stdout.toString('utf8')}${res.stderr}`;
        return /bsdtar|libarchive/i.test(banner);
      } catch {
        return false;
      }
    },
    bind: (executablePath, runner) => bindBsdtar(executablePath, runner),
  };
}

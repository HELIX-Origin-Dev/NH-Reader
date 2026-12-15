/**
 * WinRAR family adapter — `UnRAR`/`Rar` (Windows) and `unrar` (POSIX).
 *
 * RAR only — the right tool when CBR is all that matters. Listing is bare
 * names (`lb`), which reports no sizes, so the bomb defence lives on
 * extraction bytes (runner cap) and entry counts (service cap).
 *
 * Silent flags: `-inul` suppresses dialogs/messages — an archiver window
 * during a batch operation is a bug — and `-p-` disables password prompts so
 * an encrypted archive fails loudly instead of hanging forever.
 *
 * Extraction streams the entry through stdout (`p` = print to stdout).
 */
import type { ArchiverAdapter, BoundArchiver, CommandRunner } from '../types';
import { bindBareNameArchiver } from './shared';

function bindWinRar(id: string, executablePath: string, runner: CommandRunner): BoundArchiver {
  return bindBareNameArchiver(
    {
      id,
      tier: 'installed',
      formats: ['rar'],
      executablePath,
      listArgs: (archivePath) => ['lb', '-inul', archivePath],
      extractArgs: (archivePath, entryPath) => [
        'p', '-inul', '-p-', archivePath, entryPath,
      ],
    },
    runner
  );
}

export function createWinRarAdapter(): ArchiverAdapter {
  return {
    id: 'winrar',
    tier: 'installed',
    formats: ['rar'],
    executables: ['UnRAR.exe', 'unrar', 'UnRAR', 'Rar.exe', 'rar', 'Rar'],
    bind: (executablePath, runner) => bindWinRar('winrar', executablePath, runner),
  };
}

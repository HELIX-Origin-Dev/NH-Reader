/**
 * The real `CommandRunner`: spawns an archiver CLI and collects its output.
 *
 * Notes that matter:
 *  - `maxStdoutBytes` maps to Node's `maxBuffer`, which is the actual
 *    decompression-bomb floor — a tool cannot stream gigabytes past a cap it
 *    never sees.
 *  - Non-zero exit throws. Tools that can corrupt output "with warnings"
 *    must fail loudly here; a clear failure beats silently wrong pages.
 *  - `windowsHide: true` and no inherited console: an archiver popping a
 *    window during a batch operation is a bug (§3.5 "silent flags").
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { ArchiveTooLargeError, type CommandRunner } from './types';

const execFileAsync = promisify(execFile);

export const DEFAULT_COMMAND_TIMEOUT_MS = 120_000;
export const DEFAULT_MAX_STDOUT_BYTES = 256 * 1024 * 1024;

export function createExecRunner(): CommandRunner {
  return async (executablePath, args, options = {}) => {
    const maxStdoutBytes = options.maxStdoutBytes ?? DEFAULT_MAX_STDOUT_BYTES;

    try {
      const { stdout, stderr } = await execFileAsync(executablePath, args, {
        encoding: 'buffer',
        maxBuffer: maxStdoutBytes,
        timeout: options.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS,
        windowsHide: true,
      });
      return { stdout: stdout as Buffer, stderr: String(stderr ?? '') };
    } catch (err) {
      const e = err as NodeJS.ErrnoException & {
        stdout?: Buffer | string;
        stderr?: Buffer | string;
        killed?: boolean;
        code?: number | string;
      };

      // maxBuffer overrun is indistinguishable from other failures at this
      // layer — both abort the child. Report it as the limit it is.
      if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
        throw new ArchiveTooLargeError(
          `tool output exceeded ${maxStdoutBytes} bytes (decompression bomb?)`
        );
      }

      const detail = String(e.stderr ?? e.stdout ?? e.message ?? '')
        .trim()
        .split(/\r?\n/)
        .slice(-3)
        .join(' | ');
      throw new Error(
        `archiver "${executablePath}" failed (exit ${String(e.code ?? 'signal')}): ${detail}`,
        { cause: err }
      );
    }
  };
}

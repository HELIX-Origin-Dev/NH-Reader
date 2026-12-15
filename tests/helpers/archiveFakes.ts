/**
 * Fakes for the archive adapter framework — no processes, no filesystem.
 */
import type {
  ArchiveEntry,
  ArchiverTier,
  ArchiverToolInfo,
  BoundArchiver,
  CommandOptions,
  CommandResult,
  CommandRunner,
} from '../../src/main/services/archive/types';

export interface RecordedCall {
  executablePath: string;
  args: string[];
  options?: CommandOptions;
}

export interface FakeRunner extends CommandRunner {
  readonly calls: RecordedCall[];
}

/**
 * Runner that records every invocation and answers through `respond`.
 * Return a string for stdout-only output, a CommandResult, or throw.
 */
export function makeFakeRunner(
  respond: (executablePath: string, args: string[]) => CommandResult | string
): FakeRunner {
  const calls: RecordedCall[] = [];
  const runner = (async (executablePath, args, options) => {
    calls.push({ executablePath, args, options });
    const result = respond(executablePath, args);
    return typeof result === 'string' ? { stdout: Buffer.from(result), stderr: '' } : result;
  }) as FakeRunner;
  (runner as { calls: RecordedCall[] }).calls = calls;
  return runner;
}

export interface FakeArchiverOptions {
  toolId?: string;
  tier?: ArchiverTier;
  formats: readonly string[];
  entries?: ArchiveEntry[];
  extractData?: Buffer;
  executablePath?: string;
}

export interface FakeArchiver extends BoundArchiver {
  readonly listCalls: string[];
  readonly extractCalls: Array<{ archivePath: string; entryPath: string; maxBytes?: number }>;
}

export function makeFakeArchiver(options: FakeArchiverOptions): FakeArchiver {
  const listCalls: string[] = [];
  const extractCalls: FakeArchiver['extractCalls'] = [];

  const info: ArchiverToolInfo = {
    toolId: options.toolId ?? 'fake',
    tier: options.tier ?? 'installed',
    executablePath: options.executablePath ?? '/fake/tool',
  };

  return {
    info,
    formats: options.formats,
    listCalls,
    extractCalls,
    async list(archivePath: string) {
      listCalls.push(archivePath);
      return options.entries ?? [];
    },
    async extract(archivePath: string, entryPath: string, opts?: { maxBytes?: number }) {
      extractCalls.push({ archivePath, entryPath, maxBytes: opts?.maxBytes });
      return options.extractData ?? Buffer.from('bytes');
    },
  } as FakeArchiver;
}

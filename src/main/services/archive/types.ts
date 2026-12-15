/**
 * Archive tooling contract — the request shape every archiver adapter speaks.
 *
 * CBZ (ZIP) is deliberately **not** a format here: the custom streaming ZIP
 * reader (`services/cbzReader.ts`) owns it. These adapters exist for the
 * formats that path cannot serve — CBR (RAR) and CB7 (7z) — by delegating to
 * an installed archive tool. See HANDOFF §3.5 for the three-tier design.
 *
 * Nothing outside `services/archive/` may know a tool-specific argument.
 */

/** Comic archive container formats handled by external tools. */
export type ArchiveFormat = 'rar' | 'sevenzip';

/** Where the tool came from — recorded so support requests are diagnosable. */
export type ArchiverTier = 'installed' | 'bundled' | 'system';

export interface ArchiveEntry {
  /** `'/'`-separated path inside the archive, exactly as listed by the tool. */
  path: string;
  /** Uncompressed size in bytes; 0 when the tool does not report sizes. */
  size: number;
  isDirectory: boolean;
}

/** Which tool served a request — "report which tool was used". */
export interface ArchiverToolInfo {
  toolId: string;
  tier: ArchiverTier;
  executablePath: string;
}

export interface CommandResult {
  stdout: Buffer;
  stderr: string;
}

export interface CommandOptions {
  /** Hard cap on stdout — the decompression-bomb floor for extraction. */
  maxStdoutBytes?: number;
  timeoutMs?: number;
}

/**
 * Runs a tool and returns its output. Throws on non-zero exit or on
 * exceeding `maxStdoutBytes`. Injectable so tests never spawn processes.
 */
export type CommandRunner = (
  executablePath: string,
  args: string[],
  options?: CommandOptions
) => Promise<CommandResult>;

/** A tool bound to its executable and a runner — ready to use. */
export interface BoundArchiver {
  readonly info: ArchiverToolInfo;
  readonly formats: readonly ArchiveFormat[];

  /** List every entry the tool can see, including directories. */
  list(archivePath: string): Promise<ArchiveEntry[]>;

  /**
   * Extract one entry's bytes. Streams through the tool's stdout — never a
   * temp file — so the custom-ZIP no-disk principle holds for these formats
   * too where the tool supports it.
   */
  extract(
    archivePath: string,
    entryPath: string,
    options?: { maxBytes?: number }
  ): Promise<Buffer>;
}

/** Tool knowledge in pure form: names to probe, formats covered, how to bind. */
export interface ArchiverAdapter {
  readonly id: string;
  readonly tier: ArchiverTier;
  /** Formats this adapter can list **and** extract. */
  readonly formats: readonly ArchiveFormat[];
  /** Candidate executable names, most preferred first (all spellings). */
  readonly executables: readonly string[];
  /**
   * Extra directories to search for this adapter's executables before the
   * global list — e.g. the app's own bundled tools directory (tier 2).
   */
  readonly searchDirs?: readonly string[];
  /**
   * Optional runtime capability check. Used to distinguish tools that share a
   * name but not a format set — e.g. bsdtar (reads RAR) from GNU tar (which
   * cannot).
   */
  verify?(runner: CommandRunner, executablePath: string): Promise<boolean>;
  bind(executablePath: string, runner: CommandRunner): BoundArchiver;
}

// ── Errors — failures are explicit, never silent ──────────────────────────

const FORMAT_LABELS: Record<ArchiveFormat, string> = {
  rar: 'CBR (RAR)',
  sevenzip: 'CB7 (7z)',
};

/** No discovered tool covers this format. */
export class NoArchiverAvailableError extends Error {
  readonly format: ArchiveFormat;

  constructor(format: ArchiveFormat) {
    super(
      `No available archive tool can read ${FORMAT_LABELS[format]}. ` +
        'Install 7-Zip or WinRAR, or convert the file to CBZ.'
    );
    this.name = 'NoArchiverAvailableError';
    this.format = format;
  }
}

/** Not a format this pipeline handles (CBZ belongs to the custom reader). */
export class UnsupportedFormatError extends Error {
  constructor(filePath: string, reason: string) {
    super(`Unsupported comic archive "${filePath}": ${reason}`);
    this.name = 'UnsupportedFormatError';
  }
}

/** Entry path attempts traversal, absolute paths, or other escapes. */
export class UnsafeEntryError extends Error {
  constructor(entryPath: string) {
    super(`Refusing unsafe archive entry path: ${JSON.stringify(entryPath)}`);
    this.name = 'UnsafeEntryError';
  }
}

/** An archive exceeds the configured decompression-bomb limits. */
export class ArchiveTooLargeError extends Error {
  constructor(reason: string) {
    super(`Archive exceeds safety limits: ${reason}`);
    this.name = 'ArchiveTooLargeError';
  }
}

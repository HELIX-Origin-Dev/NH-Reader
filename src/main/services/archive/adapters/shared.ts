/**
 * Shared plumbing for archivers whose listing is "one entry name per line"
 * (WinRAR's `lb`, bsdtar's `-tf`).
 *
 * Those tools do not report sizes in this mode, so the decompression-bomb
 * defence lives where it must anyway: entry-count caps on listings and byte
 * caps on extraction output (enforced by the runner + service).
 */
import type {
  ArchiveEntry,
  ArchiverTier,
  ArchiveFormat,
  BoundArchiver,
  CommandRunner,
} from '../types';

/** Parse a bare "one name per line" listing. */
export function parseBareNameListing(stdout: string): ArchiveEntry[] {
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((name) => ({
      path: name,
      size: 0,
      isDirectory: name.endsWith('/') || name.endsWith('\\'),
    }));
}

export interface BareNameToolSpec {
  id: string;
  tier: ArchiverTier;
  formats: readonly ArchiveFormat[];
  executablePath: string;
  /** Silent flags included here — every tool's argv is its adapter's secret. */
  listArgs(archivePath: string): string[];
  extractArgs(archivePath: string, entryPath: string): string[];
}

export function bindBareNameArchiver(
  spec: BareNameToolSpec,
  runner: CommandRunner
): BoundArchiver {
  return {
    info: { toolId: spec.id, tier: spec.tier, executablePath: spec.executablePath },
    formats: spec.formats,

    async list(archivePath) {
      const res = await runner(spec.executablePath, spec.listArgs(archivePath));
      return parseBareNameListing(res.stdout.toString('utf8'));
    },

    async extract(archivePath, entryPath, options) {
      const res = await runner(spec.executablePath, spec.extractArgs(archivePath, entryPath), {
        maxStdoutBytes: options?.maxBytes,
      });
      return res.stdout;
    },
  };
}

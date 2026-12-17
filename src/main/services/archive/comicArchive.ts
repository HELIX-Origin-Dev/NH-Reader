/**
 * ComicArchiveService — CBR/CB7 page access through the org-standard
 * archiver tiers (HANDOFF §3.5): bundled 7-Zip, then the OS tar floor.
 *
 * CBZ is **not** handled here: the custom streaming ZIP reader owns it, and
 * delegating CBZ to an external tool would regress random access and the
 * no-disk principle. This service is the *additional* path for formats that
 * code cannot serve.
 *
 * Responsibilities:
 *  - route a file to the best available tool by format and tier;
 *  - fail clearly (`NoArchiverAvailableError`) rather than return nothing;
 *  - report which tool served a request (`toolFor`);
 *  - enforce the security contract on entries — traversal/absolute paths are
 *    rejected before any tool sees them, listings are entry-count capped, and
 *    extraction is byte-capped against decompression bombs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { isSafeEntryName, mimeFromName, naturalCompare } from '../cbzReader';
import { defaultAdapters } from './adapters';
import { isSafeArchiveEntryPath } from './guards';
import { probeArchivers } from './probe';
import { createExecRunner } from './runner';
import { getPlatform } from '../../platform';
import {
  ArchiveTooLargeError,
  NoArchiverAvailableError,
  UnsafeEntryError,
  UnsupportedFormatError,
  type ArchiveFormat,
  type ArchiverToolInfo,
  type BoundArchiver,
  type CommandRunner,
} from './types';

export { isSafeArchiveEntryPath } from './guards';

export interface ArchiveLimits {
  /** Byte cap for one extracted entry. */
  maxEntryBytes: number;
  /** Entry-count cap for a listing. */
  maxListEntries: number;
}

export const DEFAULT_ARCHIVE_LIMITS: ArchiveLimits = {
  maxEntryBytes: 256 * 1024 * 1024,
  maxListEntries: 20_000,
};

export interface ComicArchiveOptions {
  runner?: CommandRunner;
  /** Pre-resolved archivers (tests, warm cache). Defaults to live probing. */
  resolveArchivers?: () => Promise<BoundArchiver[]>;
  limits?: Partial<ArchiveLimits>;
}

/**
 * The bundled 7-Zip dir staged by the packager into resources/bin/
 * (packaged) or the payload layout (dev). Undefined when no bundled
 * set is present — the probe then runs on the OS tar floor alone.
 */
function bundledBinDir(): string | undefined {
  const binary = getPlatform().id === 'windows' ? '7z.exe' : '7zz';
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, 'bin')]
    : [path.resolve(__dirname, '..', '..', '..', 'build', 'app', 'payload', 'resources', 'bin')];
  return candidates.find((dir) => fs.existsSync(path.join(dir, binary)));
}

export class ComicArchiveService {
  private readonly runner: CommandRunner;
  private readonly limits: ArchiveLimits;
  private readonly resolve: () => Promise<BoundArchiver[]>;
  private cache: Promise<BoundArchiver[]> | null = null;

  constructor(options: ComicArchiveOptions = {}) {
    this.runner = options.runner ?? createExecRunner();
    this.limits = { ...DEFAULT_ARCHIVE_LIMITS, ...options.limits };
    this.resolve =
      options.resolveArchivers ??
      (() => probeArchivers(this.runner, { adapters: defaultAdapters(bundledBinDir()) }));
  }

  /** Format of a comic archive by extension. CBR→RAR, CB7→7z. */
  static formatFor(archivePath: string): ArchiveFormat {
    const lower = archivePath.toLowerCase();
    if (lower.endsWith('.cbr')) return 'rar';
    if (lower.endsWith('.cb7')) return 'sevenzip';
    throw new UnsupportedFormatError(
      archivePath,
      'expected .cbr (RAR) or .cb7 (7z) — .cbz is read by the built-in reader'
    );
  }

  /** Best available tool for this file. Throws when none covers the format. */
  async selectArchiver(archivePath: string): Promise<BoundArchiver> {
    const format = ComicArchiveService.formatFor(archivePath);
    const archivers = await this.getArchivers();
    const chosen = archivers.find((candidate) => candidate.formats.includes(format));
    if (!chosen) throw new NoArchiverAvailableError(format);
    return chosen;
  }

  /** The tool that would serve this file — "report which tool was used". */
  async toolFor(archivePath: string): Promise<ArchiverToolInfo | null> {
    try {
      return (await this.selectArchiver(archivePath)).info;
    } catch {
      return null;
    }
  }

  /**
   * Comic page names in natural reading order (page 2 before page 10),
   * filtered to safe image entries.
   */
  async listComicImages(archivePath: string): Promise<string[]> {
    const archiver = await this.selectArchiver(archivePath);
    const entries = await archiver.list(archivePath);

    if (entries.length > this.limits.maxListEntries) {
      throw new ArchiveTooLargeError(
        `lists ${entries.length} entries (cap ${this.limits.maxListEntries})`
      );
    }

    return entries
      .filter((entry) => !entry.isDirectory)
      .filter((entry) => isSafeEntryName(entry.path) && isSafeArchiveEntryPath(entry.path))
      .filter((entry) => mimeFromName(entry.path).startsWith('image/'))
      .map((entry) => entry.path)
      .sort(naturalCompare);
  }

  /** One entry's bytes, streamed through the tool's stdout — never a temp file. */
  async readComicEntry(archivePath: string, entryPath: string): Promise<Buffer> {
    if (!isSafeArchiveEntryPath(entryPath)) throw new UnsafeEntryError(entryPath);
    const archiver = await this.selectArchiver(archivePath);
    return archiver.extract(archivePath, entryPath, { maxBytes: this.limits.maxEntryBytes });
  }

  private async getArchivers(): Promise<BoundArchiver[]> {
    this.cache ??= this.resolve();
    return this.cache;
  }
}

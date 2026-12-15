/**
 * Platform adapter contract.
 *
 * Every OS-specific decision lives behind this interface, in one module per
 * platform (`windows.ts`, `macos.ts`, `linux.ts`). Nothing else in the codebase
 * should branch on `process.platform` — it asks its platform adapter instead.
 *
 * Why this exists: an Electron app ships to Windows, macOS and Linux, and the
 * differences are not cosmetic. Filesystem naming rules, directory layout,
 * reserved names and tool locations all differ. Scattering `if (isWin)`
 * through feature code produces "Windows with fallbacks"; a per-OS adapter
 * produces genuine support for each.
 */

export type PlatformId = 'windows' | 'macos' | 'linux';

export interface AppDirectories {
  configDir: string;
  dataDir: string;
  downloadsDir: string;
  cacheDir: string;
  settingsFile: string;
  libraryFile: string;
  vaultFile: string;
}

export interface PlatformAdapter {
  readonly id: PlatformId;

  /**
   * Per-platform application directory layout.
   *
   * @param rootOverride Replace the platform-derived base entirely. Tests use
   *   this to point at a temp directory instead of the user's real profile.
   */
  directories(rootOverride?: string): AppDirectories;

  /**
   * Make a string safe as a single path segment **on this OS**.
   *
   * Note this is per-platform, so the same title can yield a different name on
   * different systems. Callers that need a name portable across all three
   * should use `portableFileName` instead.
   */
  sanitizeFileName(input: string): string;

  /**
   * True when a path segment is legal on this OS without modification.
   * Used to validate names that arrived from elsewhere (imports, restored
   * downloads) rather than to generate them.
   */
  isValidFileName(name: string): boolean;

  /**
   * Directories where installed programs conventionally live, most
   * conventional first.
   *
   * Used to locate tools by probing — deliberately **not** by reading
   * file-type associations, which Windows 11 protects with a machine-bound
   * hash (`UserChoiceLatest`) and the UCPD kernel driver. `PATH` is searched
   * in addition to these.
   */
  searchProgramDirs(): string[];
}

/**
 * Extraction safety (HANDOFF §3.5 "Security").
 *
 * Third-party extraction is still our problem: the tool writes where it is
 * told, so the entry path must be validated *before* any tool sees it.
 * Covers path traversal ("zip-slip"), absolute paths on either family of
 * filesystems, and the macOS metadata noise that tools faithfully extract.
 */

/** Windows drive-absolute (`C:\…`, `C:/…`). */
const WINDOWS_DRIVE_RE = /^[a-zA-Z]:/;

/**
 * True when an entry path is safe to list and extract.
 *
 * Rejects: empty names, absolute paths (POSIX or Windows), any `..` segment
 * in any separator style, and `__MACOSX` resource-fork noise.
 */
export function isSafeArchiveEntryPath(entryPath: string): boolean {
  if (!entryPath) return false;

  const normalised = entryPath.replace(/\\/g, '/');
  if (normalised.startsWith('/')) return false;
  if (WINDOWS_DRIVE_RE.test(normalised)) return false;

  const segments = normalised.split('/');
  if (segments.some((segment) => segment === '..')) return false;

  if (normalised.startsWith('__MACOSX/')) return false;
  return true;
}

/** Display name for diagnostics: `a/b/page.jpg` → `page.jpg`. */
export function entryBaseName(entryPath: string): string {
  const normalised = entryPath.replace(/\\/g, '/');
  return normalised.slice(normalised.lastIndexOf('/') + 1);
}

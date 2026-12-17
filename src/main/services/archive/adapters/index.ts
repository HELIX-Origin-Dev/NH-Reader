/**
 * Adapter registry — the explicit format→tool coverage matrix (§3.5,
 * org-standard tiers): bundled official 7-Zip first, OS tar as the
 * floor. Installed-archiver probing (system 7z/7za/WinRAR) was
 * removed org-wide — extraction must work identically on a bare
 * machine with nothing installed (LZ extractor precedent).
 *
 * | adapter        | tier    | CBR (RAR) | CB7 (7z) | notes                        |
 * |----------------|---------|-----------|----------|------------------------------|
 * | 7z-bundled     | bundled | yes       | yes      | pinned official set staged   |
 * |                |         |           |          | into resources/bin/ at       |
 * |                |         |           |          | packaging (7z.exe + 7z.dll)  |
 * | bsdtar (tar)   | system  | partial   | no       | bsdtar only (verify declines |
 * |                |         |           |          | GNU tar); RAR4-classic reads |
 *
 * Ranking: tier (bundled → system), then format coverage, then
 * declaration order. The installed-tier factories remain in their
 * modules for reference/tests but are not in the default registry.
 */
import type { ArchiverAdapter } from '../types';
import { createBundledSevenZipAdapter } from './sevenZip';
import { createBsdtarAdapter } from './bsdtar';

export { parseSevenZipListing, BUNDLED_SEVENZIP_VERSION } from './sevenZip';
export { parseBareNameListing } from './shared';

/** The org-standard adapter set: bundled 7-Zip, then the OS tar floor. */
export function defaultAdapters(bundledDir?: string): ArchiverAdapter[] {
  return [...(bundledDir ? [createBundledSevenZipAdapter(bundledDir)] : []), createBsdtarAdapter()];
}

/**
 * Adapter registry — the explicit format→tool coverage matrix (§3.5).
 *
 * | adapter        | tier      | CBR (RAR) | CB7 (7z) | notes                        |
 * |----------------|-----------|-----------|----------|------------------------------|
 * | 7z             | installed | yes       | yes      | plugin codecs — the winner   |
 * | winrar         | installed | yes       | no       | RAR specialist               |
 * | 7za            | installed | **no**    | yes      | no plugins — never claims RAR|
 * | 7z-bundled     | bundled   | yes       | yes      | shipped 7z.dll + codecs      |
 * | bsdtar (tar)   | system    | partial   | no       | bsdtar only (verify declines |
 * |                |           |           |          | GNU tar); RAR4-classic reads |
 *
 * Ranking when several can serve a format: tier (installed → bundled →
 * system), then format coverage (more is better), then declaration order.
 */
import type { ArchiverAdapter } from '../types';
import { createBundledSevenZipAdapter, createSevenZipAdapter, createSevenZipAloneAdapter } from './sevenZip';
import { createWinRarAdapter } from './winrar';
import { createBsdtarAdapter } from './bsdtar';

export { parseSevenZipListing } from './sevenZip';
export { parseBareNameListing } from './shared';

/** The adapters every app can use, preference order within a tier. */
export function defaultAdapters(bundledDir?: string): ArchiverAdapter[] {
  return [
    createSevenZipAdapter(),
    createWinRarAdapter(),
    createSevenZipAloneAdapter(),
    ...(bundledDir ? [createBundledSevenZipAdapter(bundledDir)] : []),
    createBsdtarAdapter(),
  ];
}

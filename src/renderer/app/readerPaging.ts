/**
 * Reader paging math — pure functions behind ReaderPage's mode logic.
 *
 * Double-page spreads pair as cover-solo (page 1), then 2–3, 4–5, … so a
 * turn always advances by a whole spread. Extracted from the component so
 * the pairing/stepping rules are unit-testable without a DOM.
 */
import type { ReaderMode } from '@shared/types';

/** First page of the spread containing `page` (solo cover at page 1). */
export function readerPairStart(mode: ReaderMode, page: number): number {
  if (mode !== 'double' || page <= 1) return page;
  return page % 2 === 0 ? page : page - 1;
}

/** Pages rendered by single/double modes at `page`, clamped to the document. */
export function readerVisiblePages(mode: ReaderMode, page: number, numPages: number): number[] {
  if (mode !== 'double') return [page];
  const start = readerPairStart(mode, page);
  if (start === 1) return [1];
  return [start, start + 1].filter((n) => n <= numPages);
}

/** Page after one step (forward = reading direction), clamped to [1, numPages]. */
export function readerStepPage(
  mode: ReaderMode,
  page: number,
  numPages: number,
  forward: boolean
): number {
  let next: number;
  if (mode === 'double') {
    const pairStart = readerPairStart(mode, page);
    if (forward) {
      next = pairStart === 1 ? 2 : pairStart + 2;
    } else {
      next = pairStart <= 2 ? 1 : pairStart - 2;
    }
  } else {
    next = forward ? page + 1 : page - 1;
  }
  return Math.min(Math.max(1, next), numPages);
}

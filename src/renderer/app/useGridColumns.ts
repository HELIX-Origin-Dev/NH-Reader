import { useEffect, useState } from 'react';

/**
 * Dynamic grid sizing at every screen shape (user direction,
 * 2026-12-20): columns-per-row and max items-per-page derive from the
 * actual available width, so grids fit any width/height/DPI — phones
 * (either orientation), tablets, snapped windows, desktop, 4K —
 * instead of fixed counts tuned for one window size.
 *
 * Rows per page stays 4; pageSize = cols × 4. The formula mirrors the
 * CSS `repeat(auto-fill, minmax(min(10rem, 100%), 1fr))` used by the
 * Browse/Discover/Dashboard grids (160px min card + 0.65rem gap).
 * The width measured is the shell scroll area's actual content box
 * (clientWidth minus its padding) — exactly what CSS lays out against,
 * scrollbar included in the subtraction (boundary widths otherwise
 * flip a column between JS paging and CSS rendering).
 */

export const GRID_ROWS = 4;

/** Hard display limits (user direction 2026-12-23): dynamic sizing must
 *  stay within the device/display's own bounds — columns derive from
 *  the measured content width and are clamped, and items-per-page is
 *  capped absolutely, so ultrawide/4K/phone windows can never produce
 *  absurd column or item counts. */
export const GRID_MAX_COLS = 16;
export const GRID_MAX_PAGE_SIZE = 64;

const MOBILE_QUERY = '(max-width: 640px)';

export function gridColumnsFor(contentWidth: number): number {
  return Math.min(GRID_MAX_COLS, Math.max(1, Math.floor((contentWidth + 10.4) / 170.4)));
}

/** Actual content-box width of the shell scroll area (excludes its
 *  scrollbar + padding) — the width CSS auto-fill lays out against. */
function contentBoxWidth(): number {
  const main = document.querySelector('main');
  if (main) {
    const cs = getComputedStyle(main);
    const width =
      main.clientWidth - (Number.parseFloat(cs.paddingLeft) || 0) - (Number.parseFloat(cs.paddingRight) || 0);
    if (width > 0) return width;
  }
  const width = document.documentElement.clientWidth || window.innerWidth;
  return Math.max(0, width - (width <= 640 ? 32 : 64));
}

interface GridSize {
  cols: number;
  /** Items per page: cols × GRID_ROWS. */
  pageSize: number;
  isMobile: boolean;
}

function readGridSize(rowsPerPage: number): GridSize {
  const cols = gridColumnsFor(contentBoxWidth());
  return {
    cols,
    pageSize: Math.min(GRID_MAX_PAGE_SIZE, cols * rowsPerPage),
    isMobile: window.matchMedia(MOBILE_QUERY).matches,
  };
}

/**
 * Dynamic grid sizing. `rowsPerPage` defaults to GRID_ROWS (Browse
 * paging); Discover passes a larger row count so its single feed page
 * fills the viewport at any window size instead of a fixed cap.
 */
export function useGridColumns(rowsPerPage: number = GRID_ROWS): GridSize {
  const [size, setSize] = useState<GridSize>(() =>
    typeof window === 'undefined'
      ? { cols: 8, pageSize: Math.min(GRID_MAX_PAGE_SIZE, 8 * rowsPerPage), isMobile: false }
      : readGridSize(rowsPerPage)
  );

  useEffect(() => {
    const onResize = () => setSize(readGridSize(rowsPerPage));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [rowsPerPage]);

  return size;
}

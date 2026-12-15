import { filterGalleries } from '@shared/filterEngine';
import type { FilterSettings, NhGalleryListResponse, NhGallerySummary } from '@shared/types';

/**
 * Filter-aware feed paging.
 *
 * Server pages hold a fixed count (25); hard filtering can gut a page
 * (a broad account blacklist may remove almost everything), leaving
 * grids with a couple of lonely covers. This collector keeps fetching
 * following server pages — bounded, and mostly cache hits via the main
 * client's persistent cache — until the visible count fills the page,
 * the server pages run out, or the fetch budget is spent.
 *
 * Route-page semantics stay simple: the route page is the *starting*
 * server page; Next/Prev move by one route page, so a backfilled item
 * can appear again on the next view. Nothing is ever skipped unseen.
 */
export interface VisiblePage {
  visible: NhGallerySummary[];
  hiddenCount: number;
  /** Server pages total reported by the API (from the first response). */
  numPages: number;
  /** Last server page consumed (including backfill). */
  endServerPage: number;
}

export async function collectVisiblePage(args: {
  startPage: number;
  fetchPage: (page: number) => Promise<NhGalleryListResponse>;
  filters: FilterSettings;
  accountBlacklistIds: number[];
  /** Visible items to aim for (one server page's worth by default). */
  targetCount?: number;
  /** Max server pages to consume for one view, start page included. */
  maxServerPages?: number;
}): Promise<VisiblePage> {
  const targetCount = args.targetCount ?? 25;
  // Budget: broad blacklists can hide most of several pages (100+
  // hidden seen in practice); 10 pages = 250 candidates worst-case,
  // after which an honestly sparse grid beats endless fetching.
  // Pages are persistent-cache backed, so repeats are near-free.
  const maxServerPages = Math.max(1, args.maxServerPages ?? 10);
  const visible: NhGallerySummary[] = [];
  let hiddenCount = 0;
  let numPages = 1;
  let page = Math.max(1, args.startPage);
  let fetched = 0;

  while (
    visible.length < targetCount &&
    fetched < maxServerPages &&
    (fetched === 0 || page <= numPages)
  ) {
    const res = await args.fetchPage(page);
    fetched++;
    numPages = Math.max(1, res.num_pages ?? page);
    const filtered = filterGalleries(res.result ?? [], args.filters, args.accountBlacklistIds);
    visible.push(...filtered.visible);
    hiddenCount += filtered.hiddenCount;
    page++;
  }

  return { visible, hiddenCount, numPages, endServerPage: page - 1 };
}

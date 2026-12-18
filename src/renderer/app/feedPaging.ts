import { filterGalleries } from '@shared/filterEngine';
import type { FilterSettings, NhGalleryListResponse, NhGallerySummary } from '@shared/types';

/**
 * Filter-aware feed paging.
 *
 * Server pages hold a fixed count (25); hard filtering can gut a page
 * (a broad account blacklist may remove almost everything), leaving
 * grids with a couple of lonely covers or overflowing past the grid row
 * count. This collector keeps fetching following server pages — bounded,
 * and mostly cache hits via the main client's persistent cache — until
 * the visible count fills `targetCount`, the server pages run out, or
 * the fetch budget is spent, slicing cleanly at `targetCount` and
 * returning an exact cursor for the next virtual page so page changes
 * never duplicate the previous page or skip items unseen.
 */
export interface FeedCursor {
  serverPage: number;
  /** Visible (post-filter) items already consumed on `serverPage`. */
  offset: number;
}

export interface VisiblePage {
  visible: NhGallerySummary[];
  hiddenCount: number;
  /** Server pages total reported by the API (from the fetched responses). */
  numPages: number;
  /** Last server page consumed (including backfill). */
  endServerPage: number;
  /** Cursor for the next page, or null when the feed is exhausted. */
  nextCursor: FeedCursor | null;
}

export async function collectVisiblePage(args: {
  startPage: number;
  startOffset?: number;
  excludeIds?: ReadonlySet<number>;
  fetchPage: (page: number) => Promise<NhGalleryListResponse>;
  filters: FilterSettings;
  accountBlacklistIds: number[];
  /** Visible items to aim for and cap at (one server page by default). */
  targetCount?: number;
  /** Grid column count; when set and more pages remain, trims partial tail rows into nextCursor. */
  rowSize?: number;
  /** Max server pages to consume for one view, start page included. */
  maxServerPages?: number;
}): Promise<VisiblePage> {
  const targetCount = Math.max(1, args.targetCount ?? 25);
  const rowSize = args.rowSize && args.rowSize > 1 ? args.rowSize : 0;
  // Cap per-view server fetches so heavy filtering never hammers the API
  // into rate-limit (429) walls; any partial tail row rolls into nextCursor.
  const maxServerPages = Math.max(1, args.maxServerPages ?? 6);
  const visible: NhGallerySummary[] = [];
  const itemStartCursors: FeedCursor[] = [];
  const seenIds = new Set<number>(args.excludeIds);
  let hiddenCount = 0;
  let numPages = 1;
  let page = Math.max(1, args.startPage);
  const initialOffset = Math.max(0, args.startOffset ?? 0);
  let fetched = 0;
  let nextCursor: FeedCursor | null = null;
  let lastFetchedPage = page;
  let exhausted = false;

  while (
    visible.length < targetCount &&
    fetched < maxServerPages &&
    (fetched === 0 || page <= numPages)
  ) {
    let res: NhGalleryListResponse;
    try {
      res = await args.fetchPage(page);
    } catch (err) {
      // Surface an error if we have nothing to show; otherwise keep what we
      // already collected and resume from the failed page on the next turn.
      if (visible.length === 0) throw err;
      nextCursor = { serverPage: page, offset: 0 };
      exhausted = true;
      break;
    }
    fetched++;
    lastFetchedPage = page;
    numPages = Math.max(1, res.num_pages ?? page);

    const rawList = res.result ?? [];
    if (rawList.length === 0) {
      exhausted = true;
      nextCursor = null;
      break;
    }

    const filtered = filterGalleries(rawList, args.filters, args.accountBlacklistIds);
    hiddenCount += filtered.hiddenCount;

    // On the starting server page, resume right after items shown on the previous page.
    const startIdx = fetched === 1 ? Math.min(initialOffset, filtered.visible.length) : 0;
    let consumed = startIdx;

    while (consumed < filtered.visible.length && visible.length < targetCount) {
      const item = filtered.visible[consumed];
      const itemOffset = consumed;
      consumed++;
      if (!seenIds.has(item.id)) {
        seenIds.add(item.id);
        visible.push(item);
        itemStartCursors.push({ serverPage: lastFetchedPage, offset: itemOffset });
      }
    }

    if (visible.length >= targetCount) {
      if (consumed < filtered.visible.length) {
        nextCursor = { serverPage: lastFetchedPage, offset: consumed };
      } else if (lastFetchedPage < numPages) {
        nextCursor = { serverPage: lastFetchedPage + 1, offset: 0 };
      } else {
        nextCursor = null;
      }
      break;
    }

    page++;
  }

  // Budget ran out before filling targetCount, with more server pages remaining.
  if (!exhausted && visible.length < targetCount && fetched >= maxServerPages && lastFetchedPage < numPages) {
    nextCursor = { serverPage: lastFetchedPage + 1, offset: 0 };
  }

  // If more pages remain and we collected at least one full row, roll any
  // partial bottom row into the next page's cursor so grids stay flush.
  if (rowSize > 0 && nextCursor !== null && visible.length > rowSize) {
    const fullCount = Math.floor(visible.length / rowSize) * rowSize;
    if (fullCount >= rowSize && fullCount < visible.length) {
      nextCursor = itemStartCursors[fullCount];
      visible.length = fullCount;
    }
  }

  return { visible, hiddenCount, numPages, endServerPage: lastFetchedPage, nextCursor };
}

interface FeedSessionState {
  cursors: Map<number, FeedCursor | null>;
  pageIds: Map<number, number[]>;
}

const MAX_FEED_SESSIONS = 32;
const feedSessions = new Map<string, FeedSessionState>();

/** Deterministic key scoping cursor state to one feed + filter combination. */
export function buildFeedScopeKey(
  feedKey: string,
  filters: FilterSettings,
  accountBlacklistIds: readonly number[],
  targetCount: number
): string {
  return JSON.stringify({
    feedKey,
    targetCount,
    hardHideBlacklisted: filters.hardHideBlacklisted,
    syncWithAccountBlacklist: filters.syncWithAccountBlacklist,
    requiredLanguage: filters.requiredLanguage,
    excludedLanguages: [...filters.excludedLanguages].sort(),
    minPages: filters.minPages,
    maxPages: filters.maxPages,
    requiredTags: filters.requiredTags.map((t) => t.id).sort((a, b) => a - b),
    excludedTags: filters.excludedTags.map((t) => t.id).sort((a, b) => a - b),
    blacklistTags: filters.blacklistTags.map((t) => t.id).sort((a, b) => a - b),
    blacklistExemptions: [...filters.blacklistExemptions].sort((a, b) => a - b),
    mutedKeywords: [...filters.mutedKeywords].sort(),
    accountBlacklistIds: [...accountBlacklistIds].sort((a, b) => a - b),
  });
}

function getOrCreateSession(scopeKey: string): FeedSessionState {
  const existing = feedSessions.get(scopeKey);
  if (existing) {
    feedSessions.delete(scopeKey);
    feedSessions.set(scopeKey, existing);
    return existing;
  }
  if (feedSessions.size >= MAX_FEED_SESSIONS) {
    const oldestKey = feedSessions.keys().next().value;
    if (oldestKey !== undefined) feedSessions.delete(oldestKey);
  }
  const created: FeedSessionState = {
    cursors: new Map([[1, { serverPage: 1, offset: 0 }]]),
    pageIds: new Map(),
  };
  feedSessions.set(scopeKey, created);
  return created;
}

/**
 * Resolve the starting cursor and previously-seen gallery IDs for a route page.
 * Returns `startCursor: null` only if an earlier page already exhausted the feed.
 */
export function getFeedPageInput(
  scopeKey: string,
  routePage: number
): { startCursor: FeedCursor | null; excludeIds: Set<number> } {
  const page = Math.max(1, routePage);
  const session = getOrCreateSession(scopeKey);
  const stored = session.cursors.get(page);
  const startCursor = stored === undefined ? { serverPage: page, offset: 0 } : stored;
  const excludeIds = new Set<number>();
  for (const [prevPage, ids] of session.pageIds) {
    if (prevPage < page) {
      for (const id of ids) excludeIds.add(id);
    }
  }
  return { startCursor, excludeIds };
}

/** Record the items rendered on `routePage` and the exact cursor for `routePage + 1`. */
export function recordFeedPageResult(
  scopeKey: string,
  routePage: number,
  visible: readonly NhGallerySummary[],
  nextCursor: FeedCursor | null
): void {
  const page = Math.max(1, routePage);
  const session = getOrCreateSession(scopeKey);
  session.pageIds.set(
    page,
    visible.map((item) => item.id)
  );
  session.cursors.set(page + 1, nextCursor);
}

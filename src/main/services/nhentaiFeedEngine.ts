/**
 * Phase 2 of the Dual-Phase API Engine: `NhentaiFeedEngine`.
 *
 * Site-specific local filter and deterministic ID-slot engine coupled to
 * `NhentaiClient` (which itself speaks to `nhentai.net` exclusively through
 * Phase 1 `BrowserAPIEngine` + two-tier in-memory/disk `PersistentCache`).
 *
 * Why this exists:
 *  - Upstream nhentai API pages are fixed at 25 items and shift as new
 *    uploads arrive, whereas the desktop UI strictly displays **3 rows × 10
 *    doujins = 30 slots** (and mobile displays 10).
 *  - Instead of fragile renderer-side multi-page backfilling, this engine
 *    maintains a per-scope in-memory ordered ID index (`orderedIds` +
 *    `seenIds` + `itemsById`), backed by the local filesystem cache, and
 *    fills exact disjoint UI slices `[(page - 1) * pageSize, page * pageSize)`.
 *  - Result: zero duplicates between pages, zero API calls on Back /
 *    revisit / Discover→Browse handoff, and at most 1 upstream page fetch
 *    per page turn once buffered.
 */
import { buildSearchQuery, filterGalleries } from '../../shared/filterEngine';
import type {
  FilterSettings,
  NhFeedPageRequest,
  NhFeedPageResponse,
  NhGalleryListResponse,
  NhGallerySummary,
  NhSortOrder,
} from '../../shared/types';
import type { NhentaiClient } from './nhentaiClient';

export interface FeedBlacklistProvider {
  getState(): { accountBlacklistIds: number[]; user: { id: number } | null };
}

interface ScopePool {
  orderedIds: number[];
  seenIds: Set<number>;
  itemsById: Map<number, NhGallerySummary>;
  nextUpstreamPage: number;
  totalUpstreamPages: number;
  upstreamPerPage: number;
  exhausted: boolean;
  hiddenTotal: number;
  /** Serialises concurrent requests for the same scope so no upstream page is ever fetched twice. */
  lock: Promise<void>;
}

const MAX_SCOPES = 32;
/** Max new upstream API pages fetched during a single UI page turn (prevents 429 walls under heavy blacklists). */
const MAX_UPSTREAM_PAGES_PER_TURN = 4;

function buildScopeKey(
  kind: NhFeedPageRequest['kind'],
  shapedQuery: string,
  tagId: number,
  sort: NhSortOrder,
  filters: FilterSettings,
  blacklistIds: readonly number[],
  userId: number
): string {
  return JSON.stringify({
    kind,
    shapedQuery,
    tagId,
    sort,
    userId,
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
    blacklistIds: [...blacklistIds].sort((a, b) => a - b),
  });
}

export class NhentaiFeedEngine {
  private readonly client: NhentaiClient;
  private readonly auth: FeedBlacklistProvider;
  private readonly pools = new Map<string, ScopePool>();

  constructor(client: NhentaiClient, auth: FeedBlacklistProvider) {
    this.client = client;
    this.auth = auth;
  }

  clear(): void {
    this.pools.clear();
  }

  private getOrCreatePool(scopeKey: string): ScopePool {
    const existing = this.pools.get(scopeKey);
    if (existing) {
      this.pools.delete(scopeKey);
      this.pools.set(scopeKey, existing);
      return existing;
    }
    if (this.pools.size >= MAX_SCOPES) {
      const oldest = this.pools.keys().next().value;
      if (oldest !== undefined) this.pools.delete(oldest);
    }
    const created: ScopePool = {
      orderedIds: [],
      seenIds: new Set<number>(),
      itemsById: new Map<number, NhGallerySummary>(),
      nextUpstreamPage: 1,
      totalUpstreamPages: 1,
      upstreamPerPage: 25,
      exhausted: false,
      hiddenTotal: 0,
      lock: Promise.resolve(),
    };
    this.pools.set(scopeKey, created);
    return created;
  }

  private async runLocked<T>(pool: ScopePool, fn: () => Promise<T>): Promise<T> {
    const prev = pool.lock;
    let release!: () => void;
    pool.lock = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  async getFeedPage(req: NhFeedPageRequest): Promise<NhFeedPageResponse> {
    const page = Math.max(1, Math.floor(req.page || 1));
    const pageSize = Math.max(1, Math.min(60, Math.floor(req.pageSize || 32)));
    const sort: NhSortOrder = req.sort ?? 'date';
    const tagId = Math.max(0, Math.floor(req.tagId ?? 0));
    const rawQuery = (req.query ?? '').trim();
    // Normalize empty date-sorted search onto `latest` so Discover Latest and
    // Browse (empty Search) share the exact same in-memory ID pool.
    const effectiveKind: NhFeedPageRequest['kind'] =
      req.kind === 'search' && !rawQuery && sort === 'date' ? 'latest' : req.kind;

    const shapedQuery =
      effectiveKind === 'search'
        ? buildSearchQuery(rawQuery, req.filters)
        : effectiveKind === 'latest'
          ? buildSearchQuery('', req.filters)
          : '';

    const authState = this.auth.getState();
    const blacklistIds = authState.accountBlacklistIds ?? [];
    const userId = authState.user?.id ?? 0;

    const scopeKey = buildScopeKey(effectiveKind, shapedQuery, tagId, sort, req.filters, blacklistIds, userId);

    if (req.forceRefresh) {
      this.pools.delete(scopeKey);
      this.client.invalidateListCache();
    }

    const pool = this.getOrCreatePool(scopeKey);

    return this.runLocked(pool, async () => {
      const start = (page - 1) * pageSize;
      const end = page * pageSize;
      let fetchedUpstreamPages = 0;

      const fetchUpstream = (upstreamPage: number): Promise<NhGalleryListResponse> => {
        if (effectiveKind === 'latest') {
          return shapedQuery
            ? this.client.search(shapedQuery, 'date', upstreamPage)
            : this.client.getLatest(upstreamPage);
        }
        if (effectiveKind === 'search') {
          return this.client.search(shapedQuery, sort, upstreamPage);
        }
        return this.client.getTagged(tagId, sort, upstreamPage);
      };

      while (
        pool.orderedIds.length < end &&
        !pool.exhausted &&
        fetchedUpstreamPages < MAX_UPSTREAM_PAGES_PER_TURN
      ) {
        const upstreamPage = pool.nextUpstreamPage;
        let res: NhGalleryListResponse;
        try {
          res = await fetchUpstream(upstreamPage);
        } catch (err) {
          // If we already have items for this page, return them cleanly instead
          // of blanking the UI; otherwise propagate so the error/CF UI appears.
          if (pool.orderedIds.length <= start) throw err;
          break;
        }

        fetchedUpstreamPages += 1;
        pool.nextUpstreamPage = upstreamPage + 1;
        pool.totalUpstreamPages = Math.max(1, res.num_pages ?? upstreamPage);
        if (typeof res.per_page === 'number' && res.per_page > 0) {
          pool.upstreamPerPage = res.per_page;
        }

        const rawList = res.result ?? [];
        if (rawList.length === 0) {
          pool.exhausted = true;
          break;
        }

        const filtered = filterGalleries(rawList, req.filters, blacklistIds);
        pool.hiddenTotal += filtered.hiddenCount;

        for (const item of filtered.visible) {
          if (pool.seenIds.has(item.id)) continue;
          pool.seenIds.add(item.id);
          pool.orderedIds.push(item.id);
          pool.itemsById.set(item.id, item);
        }

        if (pool.nextUpstreamPage > pool.totalUpstreamPages) {
          pool.exhausted = true;
        }
      }

      const sliceIds = pool.orderedIds.slice(start, end);
      const items: NhGallerySummary[] = [];
      for (const id of sliceIds) {
        const summary = pool.itemsById.get(id);
        if (summary) items.push(summary);
      }

      const hasNext = pool.orderedIds.length > end || !pool.exhausted;
      const totalPages = pool.exhausted
        ? Math.max(1, Math.ceil(pool.orderedIds.length / pageSize))
        : Math.max(
            page + (hasNext ? 1 : 0),
            Math.ceil((pool.totalUpstreamPages * pool.upstreamPerPage) / pageSize)
          );

      return {
        items,
        page,
        pageSize,
        totalPages,
        hasNext,
        hiddenCount: pool.hiddenTotal,
        fetchedUpstreamPages,
      };
    });
  }
}

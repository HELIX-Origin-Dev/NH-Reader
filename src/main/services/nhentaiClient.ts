/**
 * Catalog API client.
 *
 * Translates the upstream REST API into typed domain objects and keeps every
 * response behind the two-tier cache. Three behaviours are deliberate and easy
 * to break if refactored carelessly:
 *
 *  - **Request de-duplication.** Concurrent identical calls share one in-flight
 *    promise, so a fast double-render does not fire two network requests.
 *  - **Cache scoping.** Account-dependent results are keyed by a hash of the
 *    signed-in user id, so one user's `is_favorited` is never served to another.
 *  - **Cloudflare challenge detection.** A challenge is surfaced as a distinct
 *    error type rather than a generic failure, because the correct user
 *    response is entirely different (open a verify window, not "try again").
 *
 * The client depends only on `AuthProvider`, not on the concrete auth service,
 * so tests can substitute a fake without pulling in Electron.
 */
import { DEFAULT_CDN_CONFIG, enrichDetailUrls, enrichSummaryUrls } from '../../shared/cdn';
import type {
  NhCdnConfig,
  NhComment,
  NhGalleryDetail,
  NhGalleryListResponse,
  NhGallerySummary,
  NhSortOrder,
  NhTag,
  NhTagType,
  NhUserProfile,
} from '../../shared/types';
import { PersistentCache, hashCacheKeyPart, type CacheTtl } from './apiCache';
import type { BrowserFetchTransport } from './browserApiEngine';

const BASE_API = 'https://nhentai.net/api/v2';

/** How long a CDN mirror list is trusted before being re-fetched. */
const CDN_REFRESH_MS = 6 * 60 * 60 * 1000;

// ── Per-resource TTLs ─────────────────────────────────────────────────────
// Short memory windows for things that churn; long disk windows so pages
// survive a restart. Gallery detail and tags are near-immutable, so they get
// the longest disk lives.

const TTL_POPULAR: CacheTtl = { memoryTtlMs: 10 * 60_000, diskTtlMs: 6 * 60 * 60_000 };
const TTL_LIST: CacheTtl = { memoryTtlMs: 10 * 60_000, diskTtlMs: 6 * 60 * 60_000 };
const TTL_GALLERY: CacheTtl = { memoryTtlMs: 30 * 60_000, diskTtlMs: 7 * 24 * 60 * 60_000 };
const TTL_RELATED: CacheTtl = { memoryTtlMs: 30 * 60_000, diskTtlMs: 24 * 60 * 60_000 };
const TTL_TAGS: CacheTtl = { memoryTtlMs: 30 * 60_000, diskTtlMs: 7 * 24 * 60 * 60_000 };
const TTL_COMMENTS: CacheTtl = { memoryTtlMs: 10 * 60_000, diskTtlMs: 6 * 60 * 60_000 };
const TTL_AUTOCOMPLETE: CacheTtl = { memoryTtlMs: 15 * 60_000, diskTtlMs: 24 * 60 * 60_000 };
const TTL_ACCOUNT: CacheTtl = { memoryTtlMs: 10 * 60_000, diskTtlMs: 60 * 60_000 };
const TTL_CDN: CacheTtl = { memoryTtlMs: CDN_REFRESH_MS, diskTtlMs: 7 * 24 * 60 * 60_000 };

/** Maximum wait between rate-limit retries. */
const MAX_RATE_RETRY_SEC = 8;

// ── Auth contract ─────────────────────────────────────────────────────────

/**
 * The slice of the auth service this client needs.
 *
 * Kept minimal and structural so the client can be exercised in tests with a
 * stub, and so the auth implementation can change without rippling here.
 */
export interface AuthProvider {
  /** Current auth state; only `user.id` is used for cache scoping. */
  getState(): { user: { id: number } | null };
  /** Session-aware fetch, carrying cookies/Cloudflare state. */
  getSession(): { fetch: AuthFetch };
  /** `Authorization` header value, or null when signed out. */
  getAuthorizationHeader(): string | null;
  /** Record whether upstream is currently challenging us. */
  setCloudflareRequired(required: boolean): void;
  /** Store the account's blacklist ids for filtering. */
  setAccountBlacklistIds(ids: number[]): void;
}

/**
 * Fetch as this client uses it: always a string URL.
 *
 * Deliberately narrower than the global `typeof fetch`. Electron's
 * `Session.fetch` accepts `string | Request` but not `URL`, so demanding the
 * global signature would reject the real implementation for a parameter we
 * never pass. Describe what is needed, not what happens to be available.
 */
export type AuthFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Thrown when upstream serves a Cloudflare interstitial instead of data. */
export class CloudflareChallengeError extends Error {
  constructor() {
    super('Cloudflare verification required. Click "Verify Cloudflare" to complete the browser check.');
    this.name = 'CloudflareChallengeError';
  }
}

export interface NhentaiClientOptions {
  /** Sent as `User-Agent` when falling back outside the browser engine. */
  userAgent: string;
  /** Phase 1 background browser-session transport (primary in Electron). */
  transport?: BrowserFetchTransport;
  /** Called once when a Cloudflare challenge is first detected. */
  onCloudflareRequired?: () => void;
  /** Optional persistent cache; omit for a memory-only client. */
  cache?: PersistentCache | null;
}

/** Normalise the API's two response shapes: bare array vs `{ result: [] }`. */
function toList<T>(raw: { result?: T[] } | T[] | undefined): T[] {
  if (Array.isArray(raw)) return raw;
  return raw?.result ?? [];
}

export class NhentaiClient {
  private readonly auth: AuthProvider;
  private readonly userAgent: string;
  private readonly transport?: BrowserFetchTransport;
  private readonly onCloudflareRequired?: () => void;
  private readonly cache: PersistentCache | null;

  private cdn: NhCdnConfig = DEFAULT_CDN_CONFIG;
  private cdnFetchedAt = 0;
  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor(auth: AuthProvider, options: NhentaiClientOptions) {
    this.auth = auth;
    this.userAgent = options.userAgent;
    this.transport = options.transport;
    this.onCloudflareRequired = options.onCloudflareRequired;
    this.cache = options.cache ?? null;
  }

  /** Short hash scoping account-dependent entries to the signed-in user. */
  private scopeKey(): string {
    return hashCacheKeyPart(String(this.auth.getState().user?.id || 0));
  }

  // ── Caching ─────────────────────────────────────────────────────────────

  /**
   * Read-through cache with request de-duplication.
   *
   * `shouldCache` lets a caller skip caching for a result that is not worth
   * keeping (an empty list, for instance) without complicating every method.
   */
  private async cachedCall<T>(
    key: string,
    ttl: CacheTtl,
    producer: () => Promise<T>,
    shouldCache: (result: T) => boolean = () => true
  ): Promise<T> {
    if (this.cache) {
      const hit = this.cache.get<T>(key);
      if (hit !== null) return hit;
    }

    // Share one request between concurrent callers for the same key.
    const pending = this.inflight.get(key);
    if (pending) return pending as Promise<T>;

    const promise = (async () => {
      const result = await producer();
      if (this.cache && shouldCache(result)) {
        this.cache.set(key, result, ttl);
      }
      return result;
    })().finally(() => {
      this.inflight.delete(key);
    });

    this.inflight.set(key, promise);
    return promise;
  }

  clearCache(): void {
    this.cache?.clear();
    this.inflight.clear();
  }

  /** Invalidate cached list/search/tag pages on explicit user refresh. */
  invalidateListCache(): void {
    this.cache?.deleteByPrefix('latest:');
    this.cache?.deleteByPrefix('search:');
    this.cache?.deleteByPrefix('tagged:');
    this.cache?.delete('popular');
  }

  getCacheStats(): { entries: number; bytes: number } {
    return this.cache?.stats() ?? { entries: 0, bytes: 0 };
  }

  // ── Transport ───────────────────────────────────────────────────────────

  private async requestJson<T>(endpoint: string, init: RequestInit = {}, allowRateRetry = true): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...((init.headers as Record<string, string>) ?? {}),
    };

    const authHeader = this.auth.getAuthorizationHeader();
    if (authHeader) headers['Authorization'] = authHeader;

    const url = `${BASE_API}${endpoint}`;
    let status: number;
    let statusText: string;
    let ok: boolean;
    let cfMitigated: string;
    let contentType: string;
    let retryAfterHeader: string | null;
    let bodyText: string;

    if (this.transport) {
      const res = await this.transport.request(url, {
        method: init.method ?? 'GET',
        headers,
        body: typeof init.body === 'string' ? init.body : undefined,
      });
      status = res.status;
      statusText = res.statusText;
      ok = res.ok;
      cfMitigated = res.headers['cf-mitigated'] ?? '';
      contentType = res.headers['content-type'] ?? '';
      retryAfterHeader = res.headers['retry-after'] ?? null;
      bodyText = res.body;
    } else {
      headers['Referer'] = 'https://nhentai.net/';
      headers['User-Agent'] = this.userAgent;
      const res = await this.auth.getSession().fetch(url, { ...init, headers });
      status = res.status;
      statusText = res.statusText;
      ok = res.ok;
      cfMitigated = res.headers.get('cf-mitigated') ?? '';
      contentType = res.headers.get('content-type') ?? '';
      retryAfterHeader = res.headers.get('retry-after');
      bodyText = status === 204 ? '' : await res.text().catch(() => '');
    }

    // A Cloudflare interstitial is HTML, not an API error — treat it as its
    // own outcome so the UI can open a verify window instead of retrying.
    if (
      (status === 403 || status === 503) &&
      (cfMitigated.includes('challenge') || contentType.includes('text/html'))
    ) {
      this.transport?.resetOrigin();
      this.auth.setCloudflareRequired(true);
      this.onCloudflareRequired?.();
      throw new CloudflareChallengeError();
    }

    if (status === 429 && allowRateRetry) {
      const declared = Number(retryAfterHeader);
      const seconds = Math.min(MAX_RATE_RETRY_SEC, Math.max(1, Number.isFinite(declared) ? declared : 2));
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
      return this.requestJson<T>(endpoint, init, false);
    }

    if (!ok) {
      throw new Error(`nhentai API ${status}: ${bodyText.slice(0, 200) || statusText}`);
    }

    this.auth.setCloudflareRequired(false);
    if (status === 204 || !bodyText) return undefined as T;
    return JSON.parse(bodyText) as T;
  }

  // ── CDN ─────────────────────────────────────────────────────────────────

  /**
   * Resolve the current mirror list, preferring the in-memory copy, then the
   * cache, then the network. Falls back to the built-in pool on any failure so
   * image resolution never depends on this call succeeding.
   */
  async getCdn(): Promise<NhCdnConfig> {
    if (Date.now() - this.cdnFetchedAt < CDN_REFRESH_MS && this.cdn.image_servers.length > 0) {
      return this.cdn;
    }

    const persisted = this.cache?.get<NhCdnConfig>('cdn');
    if (persisted && Array.isArray(persisted.image_servers) && persisted.image_servers.length > 0) {
      this.cdn = persisted;
      this.cdnFetchedAt = Date.now();
      return persisted;
    }

    try {
      const fresh = await this.requestJson<NhCdnConfig>('/cdn');
      if (Array.isArray(fresh.image_servers) && fresh.image_servers.length > 0) {
        this.cdn = fresh;
        this.cdnFetchedAt = Date.now();
        this.cache?.set('cdn', fresh, TTL_CDN);
      }
    } catch {
      // Keep whatever mirrors we have rather than failing image resolution.
    }
    return this.cdn;
  }

  // ── Catalog ─────────────────────────────────────────────────────────────

  async getPopular(): Promise<NhGallerySummary[]> {
    return this.cachedCall('popular', TTL_POPULAR, async () => {
      const cdn = await this.getCdn();
      const list = await this.requestJson<NhGallerySummary[]>('/galleries/popular');
      return toList(list).map((g) => enrichSummaryUrls(g, cdn));
    });
  }

  async getLatest(page = 1): Promise<NhGalleryListResponse> {
    return this.cachedCall(`latest:${page}`, TTL_LIST, async () => {
      const cdn = await this.getCdn();
      const data = await this.requestJson<NhGalleryListResponse>(`/galleries?page=${Math.max(1, page)}`);
      return { ...data, result: toList(data).map((g) => enrichSummaryUrls(g, cdn)) };
    });
  }

  /** An empty query is treated as a browse of the latest pages. */
  async search(query: string, sort: NhSortOrder = 'date', page = 1): Promise<NhGalleryListResponse> {
    const clean = query.trim();
    if (!clean) return this.getLatest(page);

    return this.cachedCall(`search:${clean}:${sort}:${page}`, TTL_LIST, async () => {
      const cdn = await this.getCdn();
      const qs = new URLSearchParams({ query: clean, sort, page: String(Math.max(1, page)) });
      const data = await this.requestJson<NhGalleryListResponse>(`/search?${qs.toString()}`);
      return { ...data, result: toList(data).map((g) => enrichSummaryUrls(g, cdn)) };
    });
  }

  async getTagged(tagId: number, sort: NhSortOrder = 'date', page = 1): Promise<NhGalleryListResponse> {
    return this.cachedCall(`tagged:${tagId}:${sort}:${page}`, TTL_LIST, async () => {
      const cdn = await this.getCdn();
      const qs = new URLSearchParams({
        tag_id: String(tagId),
        sort,
        page: String(Math.max(1, page)),
      });
      const data = await this.requestJson<NhGalleryListResponse>(`/galleries/tagged?${qs.toString()}`);
      return { ...data, result: toList(data).map((g) => enrichSummaryUrls(g, cdn)) };
    });
  }

  /**
   * Full gallery detail. Scoped per user because `is_favorited` differs by
   * account — caching it unscoped would leak one account's state to another.
   */
  async getGallery(id: number): Promise<NhGalleryDetail> {
    return this.cachedCall(`gallery:${id}:${this.scopeKey()}`, TTL_GALLERY, async () => {
      const cdn = await this.getCdn();
      const [raw, favStatus] = await Promise.all([
        this.requestJson<NhGalleryDetail>(`/galleries/${id}`),
        this.auth.getAuthorizationHeader()
          ? this.requestJson<{ favorited?: boolean }>(`/galleries/${id}/favorite`).catch(() => null)
          : Promise.resolve(null),
      ]);

      return enrichDetailUrls(
        {
          ...raw,
          is_favorited: favStatus ? Boolean(favStatus.favorited) : raw.is_favorited,
        },
        cdn
      );
    });
  }

  async getRelated(id: number): Promise<NhGallerySummary[]> {
    return this.cachedCall(`related:${id}`, TTL_RELATED, async () => {
      const cdn = await this.getCdn();
      const raw = await this.requestJson<{ result?: NhGallerySummary[] } | NhGallerySummary[]>(
        `/galleries/${id}/related`
      );
      return toList(raw).map((g) => enrichSummaryUrls(g, cdn));
    });
  }

  async getComments(id: number, page = 1): Promise<NhComment[]> {
    return this.cachedCall(`comments:${id}:${page}`, TTL_COMMENTS, async () => {
      const raw = await this.requestJson<{ result?: NhComment[] } | NhComment[]>(
        `/galleries/${id}/comments?page=${Math.max(1, page)}&per_page=30`
      );
      return toList(raw);
    });
  }

  /**
   * Random gallery. The endpoint may return either a full detail object or
   * just an id; only the former can be used directly, otherwise resolve the
   * id to get a properly enriched detail.
   */
  async getRandom(): Promise<NhGalleryDetail> {
    const cdn = await this.getCdn();
    const raw = await this.requestJson<NhGalleryDetail | { id: number }>('/galleries/random');
    if ('pages' in raw && Array.isArray(raw.pages)) {
      return enrichDetailUrls(raw, cdn);
    }
    return this.getGallery(raw.id);
  }

  // ── Tags ────────────────────────────────────────────────────────────────

  async autocompleteTags(query: string, type: NhTagType | null = null, limit = 15): Promise<NhTag[]> {
    const cleanQuery = query.trim();
    // Clamp hard: an unbounded limit is a trivial way to hammer the API.
    const cleanLimit = Math.min(50, Math.max(1, limit));

    return this.cachedCall(
      `tags-ac:${type ?? ''}:${cleanQuery.toLowerCase()}:${cleanLimit}`,
      TTL_AUTOCOMPLETE,
      async () => {
        const raw = await this.requestJson<{ result?: NhTag[] } | NhTag[]>('/tags/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: type ?? null, query: cleanQuery || null, limit: cleanLimit }),
        });
        return toList(raw);
      }
    );
  }

  async getTagsByType(
    tagType: NhTagType,
    sort: 'popular' | 'name' = 'popular',
    page = 1
  ): Promise<NhTag[]> {
    return this.cachedCall(`tags:${tagType}:${sort}:${page}`, TTL_TAGS, async () => {
      const raw = await this.requestJson<{ result?: NhTag[] } | NhTag[]>(
        `/tags/${tagType}?sort=${sort}&page=${Math.max(1, page)}&per_page=50`
      );
      return toList(raw);
    });
  }

  async getTagsByIds(ids: number[]): Promise<NhTag[]> {
    // De-duplicate, drop non-positive ids and cap the request size.
    const clean = Array.from(new Set(ids.filter((n) => n > 0))).slice(0, 100);
    if (clean.length === 0) return [];

    return this.cachedCall(`tags-ids:${clean.join(',')}`, TTL_TAGS, async () => {
      const raw = await this.requestJson<{ result?: NhTag[] } | NhTag[]>(`/tags/ids?ids=${clean.join(',')}`);
      return toList(raw);
    });
  }

  // ── Account ─────────────────────────────────────────────────────────────

  async getCurrentUser(): Promise<NhUserProfile | null> {
    try {
      return await this.requestJson<NhUserProfile>('/user');
    } catch {
      // Signed out or unreachable — absence is not an error here.
      return null;
    }
  }

  async getAccountFavorites(page = 1, query = ''): Promise<NhGalleryListResponse> {
    const cleanQuery = query.trim();
    return this.cachedCall(`favs:${this.scopeKey()}:${page}:${cleanQuery}`, TTL_ACCOUNT, async () => {
      const cdn = await this.getCdn();
      const qs = new URLSearchParams({ page: String(Math.max(1, page)) });
      if (cleanQuery) qs.set('q', cleanQuery);
      const data = await this.requestJson<NhGalleryListResponse>(`/favorites?${qs.toString()}`);
      return { ...data, result: toList(data).map((g) => enrichSummaryUrls(g, cdn)) };
    });
  }

  /** Toggle a favourite and invalidate the entries that now disagree. */
  async toggleAccountFavorite(galleryId: number, favorite: boolean): Promise<boolean> {
    await this.requestJson(`/galleries/${galleryId}/favorite`, {
      method: favorite ? 'POST' : 'DELETE',
    });
    this.cache?.delete(`gallery:${galleryId}:${this.scopeKey()}`);
    this.cache?.deleteByPrefix(`favs:${this.scopeKey()}:`);
    return favorite;
  }

  async getAccountBlacklistIds(): Promise<number[]> {
    try {
      const ids = await this.cachedCall(`blacklist-ids:${this.scopeKey()}`, TTL_ACCOUNT, async () => {
        const raw = await this.requestJson<{ ids?: number[] } | number[]>('/blacklist/ids');
        return Array.isArray(raw) ? raw : raw.ids ?? [];
      });
      this.auth.setAccountBlacklistIds(ids);
      return ids;
    } catch {
      // A failed blacklist fetch must not break browsing — filter with none.
      return [];
    }
  }

  async getAccountBlacklistTags(): Promise<NhTag[]> {
    const tags = await this.cachedCall(`blacklist-tags:${this.scopeKey()}`, TTL_ACCOUNT, async () => {
      const raw = await this.requestJson<{ tags?: NhTag[]; result?: NhTag[] } | NhTag[]>('/blacklist');
      return Array.isArray(raw) ? raw : raw.tags ?? raw.result ?? [];
    });
    this.auth.setAccountBlacklistIds(tags.map((t) => t.id));
    return tags;
  }

  async updateAccountBlacklist(added: number[], removed: number[]): Promise<number[]> {
    await this.requestJson('/blacklist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ added, removed }),
    });
    this.cache?.delete(`blacklist-ids:${this.scopeKey()}`);
    this.cache?.delete(`blacklist-tags:${this.scopeKey()}`);
    return this.getAccountBlacklistIds();
  }
}

/**
 * Capacitor (Android) implementation of the `window.desktop` bridge.
 *
 * On desktop, Electron's preload publishes the typed `DesktopBridge`
 * (see `src/shared/ipc.ts`). In the Capacitor WebView there is no
 * preload, so `installCapacitorBridge()` installs an API-compatible
 * implementation backed by Capacitor plugins:
 *   - catalog/account API via CapacitorHttp (native HTTP — bypasses
 *     WebView CORS, carries the same UA/referer/auth headers the
 *     desktop client sends)
 *   - settings/library/filters in Preferences (JSON blobs)
 *   - API key and PBKDF2-SHA256 PIN verifier in AndroidKeyStore via
 *     HelixSecureStorage (never in plaintext Preferences)
 *   - interactive Cloudflare session verification via HelixCloudflare
 *   - offline downloads, STORE-mode CBZ packing, and zero-extraction local
 *     page streaming via HelixDownloads + HelixOfflineWebViewClient
 *   - adshield has no Android desktop-session equivalent (disabled stub)
 *
 * The renderer is untouched: it keeps calling `window.desktop.*`.
 */
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Preferences } from '@capacitor/preferences';
import type { DesktopBridge } from '../../shared/ipc';
import { HelixCloudflare, HelixDownloads, HelixSecureStorage } from './nativePlugins';
import {
  DEFAULT_CDN_CONFIG,
  enrichDetailUrls,
  enrichSummaryUrls,
  getImageMirrorUrls,
  getThumbMirrorUrls,
} from '../../shared/cdn';
import { DEFAULT_FILTER_SETTINGS, buildSearchQuery } from '../../shared/filterEngine';
import { buildFeedScopeKey, clearFeedPool, loadBufferedPage } from '../app/feedPaging';
import type {
  NhFeedPageRequest,
  NhFeedPageResponse,
  AdShieldStats,
  AppSettings,
  AuthState,
  LibraryState,
  NhCdnConfig,
  NhComment,
  NhGalleryDetail,
  NhGalleryListResponse,
  NhGallerySummary,
  NhSortOrder,
  NhTag,
  NhTagType,
} from '../../shared/types';

const BASE_API = 'https://nhentai.net/api/v2';
const USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36 NHReaderAndroid/0.1';

const SETTINGS_KEY = 'nh.settings.v1';
const LIBRARY_KEY = 'nh.library.v1';
const LEGACY_AUTH_KEY = 'nh.auth.v1';
const AUTH_META_KEY = 'nh.auth.meta.v1';
const KEYSTORE_AUTH_SLOT = 'nh.apiKey';
const KEYSTORE_PIN_SLOT = 'nh.pin.v1';
const PBKDF2_ITERATIONS = 100_000;

type Listener = (payload: never) => void;
const listeners = new Map<string, Set<Listener>>();
function emit(channel: string, payload?: unknown): void {
  listeners.get(channel)?.forEach((cb) => (cb as Listener)(payload as never));
}
function subscribe(channel: string) {
  return (cb: Listener) => {
    if (!listeners.has(channel)) listeners.set(channel, new Set());
    listeners.get(channel)?.add(cb);
    return () => listeners.get(channel)?.delete(cb);
  };
}

async function loadJson<T>(key: string, fallback: T): Promise<T> {
  const { value } = await Preferences.get({ key });
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}
async function saveJson(key: string, value: unknown): Promise<void> {
  await Preferences.set({ key, value: JSON.stringify(value) });
}

function defaultSettings(): AppSettings {
  return {
    locale: 'en',
    adshieldEnabled: false,
    registerDeepLinks: false,
    colorScheme: 'dark',
    devLogLevel: 'info',
    prodLogLevel: null,
    sfwBlur: true,
    bossKey: 'CommandOrControl+Shift+H',
    pinEnabled: false,
    downloadFormat: 'cbz',
    downloadDir: '',
    downloadQueue: { maxConcurrency: 2, throttleKbps: 0, maxRetries: 3, retryBaseDelaySec: 5 },
    reader: {
      mode: 'single',
      direction: 'rtl',
      fit: 'height',
      preloadPages: 4,
      showPageNumbers: true,
      backgroundColor: 'obsidian',
    },
    filters: { ...DEFAULT_FILTER_SETTINGS },
    filterProfiles: [],
    activeFilterProfileId: null,
  };
}

function defaultLibrary(): LibraryState {
  return { localFavorites: [], history: [], collections: [], downloads: [] };
}

interface AuthMeta {
  user: AuthState['user'];
  accountBlacklistIds: number[];
  cloudflareRequired: boolean;
}

interface StoredAuth extends AuthMeta {
  apiKey?: string;
}

async function saveAuthMeta(meta: AuthMeta): Promise<void> {
  await saveJson(AUTH_META_KEY, meta);
}

async function loadAuth(): Promise<StoredAuth> {
  const { value: legacyRaw } = await Preferences.get({ key: LEGACY_AUTH_KEY });
  if (legacyRaw) {
    try {
      const legacy = JSON.parse(legacyRaw) as StoredAuth;
      if (legacy.apiKey) {
        await HelixSecureStorage.setSecret({ key: KEYSTORE_AUTH_SLOT, value: legacy.apiKey });
      }
      await saveAuthMeta({
        user: legacy.user ?? null,
        accountBlacklistIds: Array.isArray(legacy.accountBlacklistIds) ? legacy.accountBlacklistIds : [],
        cloudflareRequired: Boolean(legacy.cloudflareRequired),
      });
    } finally {
      await Preferences.remove({ key: LEGACY_AUTH_KEY });
    }
  }

  const meta = await loadJson<AuthMeta>(AUTH_META_KEY, {
    user: null,
    accountBlacklistIds: [],
    cloudflareRequired: false,
  });
  const { value: apiKey } = await HelixSecureStorage.getSecret({ key: KEYSTORE_AUTH_SLOT });
  return {
    ...meta,
    apiKey: apiKey ?? undefined,
  };
}

function authStateFrom(stored: StoredAuth): AuthState {
  return {
    isAuthenticated: Boolean(stored.apiKey && stored.user),
    method: stored.apiKey ? 'apikey' : 'none',
    user: stored.user,
    accountBlacklistIds: stored.accountBlacklistIds,
    cloudflareRequired: stored.cloudflareRequired,
  };
}

function toList<T>(raw: { result?: T[] } | T[] | undefined): T[] {
  if (Array.isArray(raw)) return raw;
  return raw?.result ?? [];
}

let cdnCache: NhCdnConfig = DEFAULT_CDN_CONFIG;

function extFromMediaPath(mediaPath: string | undefined): string {
  const match = mediaPath?.match(/\.([a-z0-9]+)(?:\?|#|$)/i);
  const ext = match?.[1]?.toLowerCase() ?? 'jpg';
  return ext;
}

async function requestJson<T>(endpoint: string, init: { method?: string; body?: string } = {}): Promise<T> {
  const [stored, sessionInfo] = await Promise.all([
    loadAuth(),
    HelixCloudflare.getSessionInfo().catch(() => null),
  ]);
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Referer: 'https://nhentai.net/',
    'User-Agent': sessionInfo?.userAgent || USER_AGENT,
  };
  if (sessionInfo?.cookieHeader) headers['Cookie'] = sessionInfo.cookieHeader;
  if (stored.apiKey) headers['Authorization'] = `Key ${stored.apiKey}`;
  if (init.body) headers['Content-Type'] = 'application/json';

  const res = await CapacitorHttp.request({
    url: `${BASE_API}${endpoint}`,
    method: init.method ?? 'GET',
    headers,
    data: init.body,
    responseType: 'json',
  });

  const cfMitigated = String(res.headers['cf-mitigated'] ?? '');
  const contentType = String(res.headers['content-type'] ?? '');
  if (
    (res.status === 403 || res.status === 503) &&
    (cfMitigated.includes('challenge') || contentType.includes('text/html'))
  ) {
    await saveAuthMeta({
      user: stored.user,
      accountBlacklistIds: stored.accountBlacklistIds,
      cloudflareRequired: true,
    });
    emit('cloudflareRequired');
    throw new Error('Cloudflare challenge required');
  }
  if (res.status === 429) {
    const declared = Number(res.headers['retry-after']);
    const seconds = Math.min(30, Math.max(1, Number.isFinite(declared) ? declared : 2));
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    return requestJson<T>(endpoint, init);
  }
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`nhentai API ${res.status}`);
  }
  if (stored.cloudflareRequired) {
    await saveAuthMeta({
      user: stored.user,
      accountBlacklistIds: stored.accountBlacklistIds,
      cloudflareRequired: false,
    });
  }
  return res.data as T;
}

async function getCdn(): Promise<NhCdnConfig> {
  try {
    const fresh = await requestJson<NhCdnConfig>('/cdn');
    if (Array.isArray(fresh.image_servers) && fresh.image_servers.length > 0) cdnCache = fresh;
  } catch {
    // Keep the built-in pool — image resolution must never depend on this call.
  }
  return cdnCache;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function derivePinHash(pin: string, salt: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pin),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    key,
    256
  );
  return new Uint8Array(bits);
}

async function hashPin(pin: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derivePinHash(pin, salt);
  return `pbkdf2-sha256$${bytesToHex(salt)}$${bytesToHex(hash)}`;
}

async function verifyStoredPin(pin: string, encoded: string): Promise<boolean> {
  const parts = encoded.split('$');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2-sha256') return false;
  const [, saltHex, expectedHex] = parts;
  if (!/^[0-9a-f]+$/i.test(saltHex) || !/^[0-9a-f]+$/i.test(expectedHex) || expectedHex.length % 2 !== 0) {
    return false;
  }
  const salt = hexToBytes(saltHex);
  const expected = hexToBytes(expectedHex);
  const actual = await derivePinHash(pin, salt);
  return timingSafeEqual(actual, expected);
}

async function loadLibraryWithDownloads(): Promise<LibraryState> {
  const [lib, nativeDownloads] = await Promise.all([
    loadJson<LibraryState>(LIBRARY_KEY, defaultLibrary()),
    HelixDownloads.listDownloads().catch(() => ({ downloads: [] })),
  ]);
  return {
    ...lib,
    downloads: nativeDownloads.downloads,
  };
}

let listenersRegistered = false;

export function installCapacitorBridge(): boolean {
  if (!Capacitor.isNativePlatform() || window.desktop) return false;

  document.documentElement.dataset.platform = 'android';

  if (!listenersRegistered) {
    listenersRegistered = true;
    void App.addListener('backButton', ({ canGoBack }) => {
      const hash = window.location.hash;
      const hasSubRoute = Boolean(hash && hash !== '#' && hash !== '#/' && hash !== '#dashboard');
      if (canGoBack || hasSubRoute) {
        window.history.back();
      } else {
        void App.minimizeApp();
      }
    });
    void App.addListener('appUrlOpen', ({ url }) => {
      if (url) emit('deepLink', url);
    });
    void HelixDownloads.addListener('downloadProgress', (progress) => {
      emit('downloadProgress', progress);
      if (progress.status === 'completed') {
        void loadLibraryWithDownloads().then((lib) => emit('libraryChanged', lib));
      }
    });
  }

  const bridge: DesktopBridge = {
    app: {
      getInfo: async () => {
        const info = await App.getInfo().catch(() => null);
        return {
          name: info?.name ?? 'NH Reader',
          version: info?.version ?? '0.0.0',
          electron: '',
          chrome: '',
          node: '',
          platform: 'android',
          // The OS/WebView owns the chrome; the renderer draws no window controls.
          windowControls: 'native',
          isPackaged: true,
        };
      },
      openExternal: async (url: string) => {
        await Browser.open({ url });
        return true;
      },
      // Android back/home owns app lifetime; there is no quit-to-tray here.
      quit: async () => {},
    },

    window: {
      minimize: async () => {},
      maximize: async () => {},
      close: async () => {},
    },

    api: {
      getCdn: async () => getCdn(),
      getPopular: async () => {
        const cdn = await getCdn();
        const raw = await requestJson<NhGallerySummary[]>('/galleries/popular');
        return toList(raw).map((g) => enrichSummaryUrls(g, cdn));
      },
      getLatest: async (page = 1) => {
        const cdn = await getCdn();
        const data = await requestJson<NhGalleryListResponse>(`/galleries?page=${Math.max(1, page)}`);
        return { ...data, result: toList(data).map((g) => enrichSummaryUrls(g, cdn)) };
      },
      search: async (query: string, sort: NhSortOrder = 'date', page = 1) => {
        const clean = query.trim();
        if (!clean) {
          const cdn = await getCdn();
          const data = await requestJson<NhGalleryListResponse>(`/galleries?page=${Math.max(1, page)}`);
          return { ...data, result: toList(data).map((g) => enrichSummaryUrls(g, cdn)) };
        }
        const cdn = await getCdn();
        const qs = new URLSearchParams({ query: clean, sort, page: String(Math.max(1, page)) });
        const data = await requestJson<NhGalleryListResponse>(`/search?${qs.toString()}`);
        return { ...data, result: toList(data).map((g) => enrichSummaryUrls(g, cdn)) };
      },
      getTagged: async (tagId: number, sort: NhSortOrder = 'date', page = 1) => {
        const cdn = await getCdn();
        const qs = new URLSearchParams({
          tag_id: String(tagId),
          sort,
          page: String(Math.max(1, page)),
        });
        const data = await requestJson<NhGalleryListResponse>(`/galleries/tagged?${qs.toString()}`);
        return { ...data, result: toList(data).map((g) => enrichSummaryUrls(g, cdn)) };
      },
      getFeedPage: async (req: NhFeedPageRequest): Promise<NhFeedPageResponse> => {
        const auth = await loadAuth();
        const sort: NhSortOrder = req.sort ?? 'date';
        const tagId = Math.max(0, Math.floor(req.tagId ?? 0));
        const rawQuery = (req.query ?? '').trim();
        const shapedQuery =
          req.kind === 'search'
            ? buildSearchQuery(rawQuery, req.filters)
            : req.kind === 'latest'
              ? buildSearchQuery('', req.filters)
              : '';
        const feedKey =
          req.kind === 'latest'
            ? shapedQuery
              ? `latest-shaped:${shapedQuery}`
              : 'latest'
            : req.kind === 'search'
              ? `search:${shapedQuery}:${sort}`
              : `tag:${tagId}:${sort}`;
        const scopeKey = buildFeedScopeKey(feedKey, req.filters, auth.accountBlacklistIds, req.pageSize);
        if (req.forceRefresh) clearFeedPool(scopeKey);
        const res = await loadBufferedPage({
          scopeKey,
          routePage: req.page,
          pageSize: req.pageSize,
          filters: req.filters,
          accountBlacklistIds: auth.accountBlacklistIds,
          maxServerPages: 4,
          fetchPage: async (serverPage) => {
            const cdn = await getCdn();
            const url =
              req.kind === 'latest'
                ? shapedQuery
                  ? `/search?${new URLSearchParams({ query: shapedQuery, sort: 'date', page: String(serverPage) }).toString()}`
                  : `/galleries?page=${Math.max(1, serverPage)}`
                : req.kind === 'search'
                  ? `/search?${new URLSearchParams({ query: shapedQuery, sort, page: String(serverPage) }).toString()}`
                  : `/galleries/tagged?${new URLSearchParams({ tag_id: String(tagId), sort, page: String(serverPage) }).toString()}`;
            const data = await requestJson<NhGalleryListResponse>(url);
            return { ...data, result: toList(data).map((g) => enrichSummaryUrls(g, cdn)) };
          },
        });
        return {
          items: res.items,
          page: Math.max(1, Math.floor(req.page || 1)),
          pageSize: req.pageSize,
          totalPages: res.totalPages,
          hasNext: res.hasNext,
          hiddenCount: res.hiddenCount,
          fetchedUpstreamPages: res.fetchedServerPages,
        };
      },
      getGallery: async (id: number) => {
        const cdn = await getCdn();
        const raw = await requestJson<NhGalleryDetail>(`/galleries/${id}`);
        return enrichDetailUrls(raw, cdn);
      },
      getRelated: async (id: number) => {
        const cdn = await getCdn();
        const raw = await requestJson<{ result?: NhGallerySummary[] } | NhGallerySummary[]>(
          `/galleries/${id}/related`
        );
        return toList(raw).map((g) => enrichSummaryUrls(g, cdn));
      },
      getComments: async (id: number, page = 1) => {
        const raw = await requestJson<{ result?: NhComment[] } | NhComment[]>(
          `/galleries/${id}/comments?page=${Math.max(1, page)}&per_page=30`
        );
        return toList(raw);
      },
      getRandom: async () => {
        const cdn = await getCdn();
        const raw = await requestJson<NhGalleryDetail | { id: number }>('/galleries/random');
        if ('pages' in raw && Array.isArray(raw.pages)) return enrichDetailUrls(raw, cdn);
        const detail = await requestJson<NhGalleryDetail>(`/galleries/${raw.id}`);
        return enrichDetailUrls(detail, cdn);
      },
      autocompleteTags: async (query: string, type: NhTagType | null = null, limit = 15) => {
        const cleanLimit = Math.min(50, Math.max(1, limit));
        const raw = await requestJson<{ result?: NhTag[] } | NhTag[]>('/tags/search', {
          method: 'POST',
          body: JSON.stringify({ type: type ?? null, query: query.trim() || null, limit: cleanLimit }),
        });
        return toList(raw);
      },
      getTagsByType: async (tagType: NhTagType, sort: 'popular' | 'name' = 'popular', page = 1) => {
        const raw = await requestJson<{ result?: NhTag[] } | NhTag[]>(
          `/tags/${tagType}?sort=${sort}&page=${Math.max(1, page)}&per_page=50`
        );
        return toList(raw);
      },
      getTagsByIds: async (ids: number[]) => {
        const clean = Array.from(new Set(ids.filter((n) => n > 0))).slice(0, 100);
        if (clean.length === 0) return [];
        const raw = await requestJson<{ result?: NhTag[] } | NhTag[]>(`/tags/ids?ids=${clean.join(',')}`);
        return toList(raw);
      },
      getCacheStats: async () => ({ entries: 0, bytes: 0 }),
    },

    auth: {
      getState: async () => authStateFrom(await loadAuth()),
      loginWithApiKey: async (apiKey: string) => {
        const clean = apiKey.trim().replace(/^Key\s+/i, '');
        const current = await loadAuth();
        await HelixSecureStorage.setSecret({ key: KEYSTORE_AUTH_SLOT, value: clean });
        await saveAuthMeta({
          user: null,
          accountBlacklistIds: current.accountBlacklistIds,
          cloudflareRequired: current.cloudflareRequired,
        });
        const user = await requestJson<AuthState['user']>('/user').catch(() => null);
        if (!user) {
          await HelixSecureStorage.removeSecret({ key: KEYSTORE_AUTH_SLOT });
          throw new Error('Could not verify API key against nhentai.net/api/v2/user.');
        }
        const refreshed = await loadAuth();
        const stored: StoredAuth = {
          user,
          accountBlacklistIds: refreshed.accountBlacklistIds,
          cloudflareRequired: refreshed.cloudflareRequired,
          apiKey: clean,
        };
        await saveAuthMeta({
          user: stored.user,
          accountBlacklistIds: stored.accountBlacklistIds,
          cloudflareRequired: stored.cloudflareRequired,
        });
        const state = authStateFrom(stored);
        emit('authChanged', state);
        return state;
      },
      openApiKeysPage: async () => {
        await Browser.open({ url: 'https://nhentai.net/user/settings#apikeys' });
      },
      logout: async () => {
        await HelixSecureStorage.removeSecret({ key: KEYSTORE_AUTH_SLOT });
        await Preferences.remove({ key: LEGACY_AUTH_KEY });
        const stored: StoredAuth = { user: null, accountBlacklistIds: [], cloudflareRequired: false };
        await saveAuthMeta(stored);
        const state = authStateFrom(stored);
        emit('authChanged', state);
        return state;
      },
      getFavorites: async (page = 1, query = '') => {
        const cdn = await getCdn();
        const qs = new URLSearchParams({ page: String(Math.max(1, page)) });
        const clean = query.trim();
        if (clean) qs.set('q', clean);
        const data = await requestJson<NhGalleryListResponse>(`/favorites?${qs.toString()}`);
        return { ...data, result: toList(data).map((g) => enrichSummaryUrls(g, cdn)) };
      },
      toggleFavorite: async (galleryId: number, favorite: boolean) => {
        await requestJson(`/galleries/${galleryId}/favorite`, { method: favorite ? 'POST' : 'DELETE' });
        return favorite;
      },
      syncBlacklist: async () => {
        const raw = await requestJson<{ tags?: NhTag[]; result?: NhTag[] } | NhTag[]>('/blacklist').catch(() => [] as NhTag[]);
        const tags = Array.isArray(raw) ? raw : raw.tags ?? raw.result ?? [];
        const stored = await loadAuth();
        await saveAuthMeta({
          user: stored.user,
          accountBlacklistIds: tags.map((t) => t.id),
          cloudflareRequired: stored.cloudflareRequired,
        });
        return tags;
      },
      updateAccountBlacklist: async (added: number[], removed: number[]) => {
        await requestJson('/blacklist', {
          method: 'POST',
          body: JSON.stringify({ added, removed }),
        });
        const raw = await requestJson<{ ids?: number[] } | number[]>('/blacklist/ids').catch(() => []);
        const ids = Array.isArray(raw) ? raw : raw.ids ?? [];
        const stored = await loadAuth();
        await saveAuthMeta({
          user: stored.user,
          accountBlacklistIds: ids,
          cloudflareRequired: stored.cloudflareRequired,
        });
        return ids;
      },
      openCloudflareVerify: async () => {
        const res = await HelixCloudflare.verify({ url: 'https://nhentai.net/' });
        if (res.verified) {
          const current = await loadAuth();
          const updated: StoredAuth = {
            ...current,
            cloudflareRequired: false,
          };
          await saveAuthMeta({
            user: updated.user,
            accountBlacklistIds: updated.accountBlacklistIds,
            cloudflareRequired: false,
          });
          emit('authChanged', authStateFrom(updated));
        }
        return { verified: res.verified };
      },
    },

    settings: {
      get: async () => loadJson<AppSettings>(SETTINGS_KEY, defaultSettings()),
      update: async (patch) => {
        const next = { ...(await loadJson<AppSettings>(SETTINGS_KEY, defaultSettings())), ...patch };
        await saveJson(SETTINGS_KEY, next);
        emit('settingsChanged', next);
        return next;
      },
      // No folder picker on Android yet (downloads land in app storage).
      pickDownloadDir: async () => null,
      saveFilterProfile: async (name: string, profileId?: string) => {
        const settings = await loadJson<AppSettings>(SETTINGS_KEY, defaultSettings());
        const current = settings.filters;
        const id = profileId ?? `p-${Date.now().toString(36)}`;
        const exists = settings.filterProfiles.some((p) => p.id === id);
        const profiles = exists
          ? settings.filterProfiles.map((p) => (p.id === id ? { ...p, name, filters: current, updatedAt: Date.now() } : p))
          : [...settings.filterProfiles, { id, name, filters: current, updatedAt: Date.now() }];
        const next = { ...settings, filterProfiles: profiles, activeFilterProfileId: id };
        await saveJson(SETTINGS_KEY, next);
        emit('settingsChanged', next);
        return next;
      },
      applyFilterProfile: async (profileId: string) => {
        const settings = await loadJson<AppSettings>(SETTINGS_KEY, defaultSettings());
        const found = settings.filterProfiles.find((p) => p.id === profileId);
        if (!found) return settings;
        const next = { ...settings, filters: found.filters, activeFilterProfileId: profileId };
        await saveJson(SETTINGS_KEY, next);
        emit('settingsChanged', next);
        return next;
      },
      renameFilterProfile: async (profileId: string, newName: string) => {
        const settings = await loadJson<AppSettings>(SETTINGS_KEY, defaultSettings());
        const next = {
          ...settings,
          filterProfiles: settings.filterProfiles.map((p) =>
            p.id === profileId ? { ...p, name: newName } : p
          ),
        };
        await saveJson(SETTINGS_KEY, next);
        emit('settingsChanged', next);
        return next;
      },
      deleteFilterProfile: async (profileId: string) => {
        const settings = await loadJson<AppSettings>(SETTINGS_KEY, defaultSettings());
        const next = {
          ...settings,
          filterProfiles: settings.filterProfiles.filter((p) => p.id !== profileId),
          activeFilterProfileId: settings.activeFilterProfileId === profileId ? null : settings.activeFilterProfileId,
        };
        await saveJson(SETTINGS_KEY, next);
        emit('settingsChanged', next);
        return next;
      },
      setPin: async (pin: string) => {
        const encoded = await hashPin(pin);
        await HelixSecureStorage.setSecret({ key: KEYSTORE_PIN_SLOT, value: encoded });
        await Preferences.remove({ key: KEYSTORE_PIN_SLOT });
        const settings = await loadJson<AppSettings>(SETTINGS_KEY, defaultSettings());
        const next = { ...settings, pinEnabled: true };
        await saveJson(SETTINGS_KEY, next);
        emit('settingsChanged', next);
        return true;
      },
      verifyPin: async (pin: string) => {
        const { value } = await HelixSecureStorage.getSecret({ key: KEYSTORE_PIN_SLOT });
        if (!value) return false;
        return verifyStoredPin(pin, value);
      },
      clearPin: async () => {
        await HelixSecureStorage.removeSecret({ key: KEYSTORE_PIN_SLOT });
        await Preferences.remove({ key: KEYSTORE_PIN_SLOT });
        const settings = await loadJson<AppSettings>(SETTINGS_KEY, defaultSettings());
        const next = { ...settings, pinEnabled: false };
        await saveJson(SETTINGS_KEY, next);
        emit('settingsChanged', next);
        return true;
      },
    },

    library: {
      get: async () => loadLibraryWithDownloads(),
      toggleLocalFavorite: async (item) => {
        const lib = await loadLibraryWithDownloads();
        const exists = lib.localFavorites.some((f) => f.galleryId === item.galleryId);
        lib.localFavorites = exists
          ? lib.localFavorites.filter((f) => f.galleryId !== item.galleryId)
          : [{ ...item, addedAt: Date.now() }, ...lib.localFavorites];
        await saveJson(LIBRARY_KEY, lib);
        emit('libraryChanged', lib);
        return lib;
      },
      recordHistory: async (item) => {
        const lib = await loadLibraryWithDownloads();
        const entry = { ...item, lastReadAt: Date.now() };
        lib.history = [entry, ...lib.history.filter((h) => h.galleryId !== item.galleryId)].slice(0, 200);
        await saveJson(LIBRARY_KEY, lib);
        emit('libraryChanged', lib);
        return lib;
      },
      clearHistory: async () => {
        const lib = await loadLibraryWithDownloads();
        lib.history = [];
        await saveJson(LIBRARY_KEY, lib);
        emit('libraryChanged', lib);
        return lib;
      },
      createCollection: async (name: string) => {
        const lib = await loadLibraryWithDownloads();
        lib.collections = [
          ...lib.collections,
          { id: `c-${Date.now().toString(36)}`, name, galleryIds: [], items: [], createdAt: Date.now() },
        ];
        await saveJson(LIBRARY_KEY, lib);
        emit('libraryChanged', lib);
        return lib;
      },
      renameCollection: async (id: string, name: string) => {
        const lib = await loadLibraryWithDownloads();
        lib.collections = lib.collections.map((c) => (c.id === id ? { ...c, name } : c));
        await saveJson(LIBRARY_KEY, lib);
        emit('libraryChanged', lib);
        return lib;
      },
      deleteCollection: async (id: string) => {
        const lib = await loadLibraryWithDownloads();
        lib.collections = lib.collections.filter((c) => c.id !== id);
        await saveJson(LIBRARY_KEY, lib);
        emit('libraryChanged', lib);
        return lib;
      },
      toggleCollectionItem: async (collectionId: string, item) => {
        const lib = await loadLibraryWithDownloads();
        lib.collections = lib.collections.map((c) => {
          if (c.id !== collectionId) return c;
          const has = (c.galleryIds ?? []).includes(item.galleryId);
          return {
            ...c,
            galleryIds: has
              ? (c.galleryIds ?? []).filter((g) => g !== item.galleryId)
              : [...(c.galleryIds ?? []), item.galleryId],
            items: has
              ? (c.items ?? []).filter((i) => i.galleryId !== item.galleryId)
              : [...(c.items ?? []), { ...item, title: item.title ?? '', thumbnailUrl: item.thumbnailUrl ?? '', numPages: item.numPages ?? 0, addedAt: Date.now() }],
          };
        });
        await saveJson(LIBRARY_KEY, lib);
        emit('libraryChanged', lib);
        return lib;
      },
      reorderCollection: async (collectionId: string, orderedGalleryIds: number[]) => {
        const lib = await loadLibraryWithDownloads();
        lib.collections = lib.collections.map((c) =>
          c.id === collectionId ? { ...c, galleryIds: orderedGalleryIds } : c
        );
        await saveJson(LIBRARY_KEY, lib);
        emit('libraryChanged', lib);
        return lib;
      },
      exportCollections: async () => ({ exported: false, count: 0 }),
      importCollections: async () => ({ imported: false, count: 0 }),
    },

    downloads: {
      start: async (gallery, format) => {
        const settings = await loadJson<AppSettings>(SETTINGS_KEY, defaultSettings());
        const cdn = await getCdn();
        const chosenFormat = format ?? settings.downloadFormat ?? 'cbz';
        const title = gallery.title.english || gallery.title.pretty || `Gallery #${gallery.id}`;
        const coverExt = extFromMediaPath(gallery.thumbnail?.path);
        const coverUrls = gallery.thumbnail?.path
          ? getThumbMirrorUrls(gallery.thumbnail.path, gallery.id, cdn)
          : [];
        const pages = gallery.pages.map((p) => {
          const ext = extFromMediaPath(p.path);
          return {
            number: p.number,
            fileName: `${String(p.number).padStart(3, '0')}.${ext}`,
            urls: getImageMirrorUrls(p.path, gallery.id, cdn),
          };
        });
        await HelixDownloads.startDownload({
          galleryId: gallery.id,
          title,
          format: chosenFormat,
          coverExt,
          coverUrls,
          pages,
          maxConcurrency: settings.downloadQueue?.maxConcurrency ?? 2,
          throttleKbps: settings.downloadQueue?.throttleKbps ?? 0,
          maxRetries: settings.downloadQueue?.maxRetries ?? 3,
          retryBaseDelaySec: settings.downloadQueue?.retryBaseDelaySec ?? 3,
        });
      },
      cancel: async (galleryId: number) => HelixDownloads.cancelDownload({ galleryId }),
      retry: async (galleryId: number) => HelixDownloads.retryDownload({ galleryId }),
      clearFinished: async () => (await HelixDownloads.clearFinished()).active,
      remove: async (galleryId: number) => {
        const res = await HelixDownloads.removeDownload({ galleryId });
        const lib = await loadJson<LibraryState>(LIBRARY_KEY, defaultLibrary());
        const updated = { ...lib, downloads: res.downloads };
        await saveJson(LIBRARY_KEY, { ...lib, downloads: [] });
        emit('libraryChanged', updated);
        return updated;
      },
      openFolder: async (galleryId: number) => HelixDownloads.openFolder({ galleryId }),
      listOfflinePages: async (galleryId: number) =>
        (await HelixDownloads.listOfflinePages({ galleryId })).pages,
      openOfflineGallery: async (galleryId: number) =>
        (await HelixDownloads.openOfflineGallery({ galleryId })).gallery,
      getActive: async () => (await HelixDownloads.getActive()).active,
    },

    adshield: {
      // No desktop adblock session on Android; report honestly disabled.
      getStats: async (): Promise<AdShieldStats> => ({
        enabled: false,
        working: false,
        blockedCount: 0,
        recentBlockedDomains: [],
      }),
      toggle: async (): Promise<AdShieldStats> => ({
        enabled: false,
        working: false,
        blockedCount: 0,
        recentBlockedDomains: [],
      }),
    },

    on: {
      downloadProgress: subscribe('downloadProgress') as DesktopBridge['on']['downloadProgress'],
      authChanged: subscribe('authChanged') as DesktopBridge['on']['authChanged'],
      cloudflareRequired: subscribe('cloudflareRequired') as DesktopBridge['on']['cloudflareRequired'],
      adshieldUpdated: subscribe('adshieldUpdated') as DesktopBridge['on']['adshieldUpdated'],
      bossKey: subscribe('bossKey') as DesktopBridge['on']['bossKey'],
      settingsChanged: subscribe('settingsChanged') as DesktopBridge['on']['settingsChanged'],
      libraryChanged: subscribe('libraryChanged') as DesktopBridge['on']['libraryChanged'],
      deepLink: subscribe('deepLink') as DesktopBridge['on']['deepLink'],
    },
  };

  window.desktop = bridge;
  return true;
}

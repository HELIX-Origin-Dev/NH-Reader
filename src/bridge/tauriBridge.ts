/**
 * Tauri implementation of `window.desktop` (`DesktopBridge`) for NH Reader.
 *
 * The backup Electron app's main process is NOT ported: its Phase-1
 * hidden-Chromium engine (`browserApiEngine.ts`) violates the org
 * native-webview rule (no hidden-browser extraction, no UA spoofing).
 * Instead, every capability maps onto Taurifier-native methods:
 *
 *  - persistence: the template's SQLite store commands
 *    (`cache_*` for settings/library/API cache, `secure_*` for the API-key
 *    vault and PIN verifier) — never webview localStorage;
 *  - network: `@tauri-apps/plugin-http` fetch (Rust reqwest, CORS-free),
 *    carrying the native webview user agent and the `Key …` Authorization
 *    header when signed in;
 *  - files: `@tauri-apps/plugin-fs` (downloads, offline pages, cover art);
 *  - dialogs/opener/global-shortcut: the bundled Tauri plugins;
 *  - windows: `@tauri-apps/api/window`.
 *
 * Backup semantics preserved where they are deliberate: request
 * de-duplication, account-scoped cache keys, per-resource TTLs with
 * stale-while-revalidate, Cloudflare-challenge surfacing as a distinct
 * error, failed-login-never-clobbers-the-vault, remember-login opt-in,
 * PIN verification that never blocks an unconfigured install, the
 * feed engine's exact disjoint UI-page slicing, mirror fallthrough,
 * shared-throttle downloads with exponential-backoff retries, and
 * CBZ (STORE-mode ZIP) packing with random-access offline reads
 * (served to the reader as blob URLs minted from the archive bytes).
 */
import { invoke } from '@tauri-apps/api/core';
import { getVersion } from '@tauri-apps/api/app';
import { appDataDir, appLocalDataDir, join as pathJoin } from '@tauri-apps/api/path';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { fetch as httpFetch } from '@tauri-apps/plugin-http';
import { open as dialogOpen, save as dialogSave } from '@tauri-apps/plugin-dialog';
import { exists, mkdir, open as openFile, readDir, readFile, remove, writeFile } from '@tauri-apps/plugin-fs';
import { openPath, openUrl } from '@tauri-apps/plugin-opener';
import { register as registerShortcut, unregister as unregisterShortcut } from '@tauri-apps/plugin-global-shortcut';
import { check as checkUpdater, type Update } from '@tauri-apps/plugin-updater';
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification';
import { DEFAULT_CDN_CONFIG, enrichDetailUrls, enrichSummaryUrls, getImageMirrorUrls, getThumbMirrorUrls } from '../shared/cdn';
import { buildSearchQuery, DEFAULT_FILTER_SETTINGS, filterGalleries } from '../shared/filterEngine';
import type { DesktopBridge } from '../shared/ipc';
import type {
  AppInfo,
  AppSettings,
  AuthState,
  DownloadFormat,
  DownloadProgress,
  DownloadedGallery,
  FilterSettings,
  LibraryState,
  NhCdnConfig,
  NhFeedPageRequest,
  NhFeedPageResponse,
  NhGalleryDetail,
  NhGalleryListResponse,
  NhGallerySummary,
  NhSortOrder,
  NhTag,
  NhTagType,
  NhUserProfile,
} from '../shared/types';
import { isSupportedLocale } from '../shared/types';

// ── Store helpers (template SQLite worker commands) ───────────────────────

async function cacheGet(key: string): Promise<string | null> {
  return invoke<string | null>('cache_get', { key }).catch(() => null);
}
async function cachePut(key: string, value: string): Promise<void> {
  await invoke('cache_put', { key, value }).catch(() => undefined);
}
async function secureGet(key: string): Promise<string | null> {
  return invoke<string | null>('secure_get', { key }).catch(() => null);
}
async function securePut(key: string, value: string): Promise<void> {
  await invoke('secure_set', { key, value }).catch(() => undefined);
}
async function secureDelete(key: string): Promise<void> {
  await invoke('secure_delete', { key }).catch(() => undefined);
}

const SETTINGS_KEY = 'nh.settings.v1';
const LIBRARY_KEY = 'nh.library.v1';
const AUTH_KEY = 'nh.auth.v1';
const PIN_KEY = 'nh.pin.v1';
const API_CACHE_PREFIX = 'nh.apicache.';
const API_CACHE_INDEX_KEY = 'nh.apicache.index.v1';
const TAG_PREFIX = 'nh.tag.';

const BASE_API = 'https://nhentai.net/api/v2';
const NH_API_KEYS_URL = 'https://nhentai.net/user/settings#apikeys';

// ── Event bus ─────────────────────────────────────────────────────────────

type Listener = (payload: never) => void;
const bus = new Map<string, Set<Listener>>();
function emit(key: string, payload: unknown): void {
  bus.get(key)?.forEach((cb) => cb(payload as never));
}
function subscribe<T>(key: string): (cb: (payload: T) => void) => () => void {
  return (cb) => {
    let set = bus.get(key);
    if (!set) {
      set = new Set();
      bus.set(key, set);
    }
    const fn = cb as Listener;
    set.add(fn);
    return () => {
      set?.delete(fn);
    };
  };
}

// ── Small helpers ─────────────────────────────────────────────────────────

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function hashPart(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

function toList<T>(raw: { result?: T[] } | T[] | undefined | null): T[] {
  if (Array.isArray(raw)) return raw;
  return raw?.result ?? [];
}

const yieldTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function sanitizeFileName(input: string): string {
  const cleaned = input
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim();
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(cleaned)) return `${cleaned}_`;
  return cleaned;
}

function getExtFromPath(relPath: string): string {
  const clean = relPath.split('?')[0];
  const match = clean.match(/\.(webp|jpg|jpeg|png|gif)$/i);
  return match ? match[1].toLowerCase() : 'webp';
}

const IMAGE_EXT_RE = /\.(webp|jpe?g|png|gif|avif)$/i;
function mimeFromName(name: string): string {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  return (
    {
      webp: 'image/webp',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      gif: 'image/gif',
      avif: 'image/avif',
    }[ext] ?? 'application/octet-stream'
  );
}

function platformId(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const platform = typeof navigator !== 'undefined' ? navigator.platform : '';
  const hay = `${platform} ${ua}`;
  if (/android/i.test(hay)) return 'android';
  if (/iphone|ipad|ipod/i.test(hay)) return 'ios';
  if (/mac/i.test(hay)) return 'darwin';
  if (/win/i.test(hay)) return 'win32';
  return 'linux';
}

// ── Defaults / directories ────────────────────────────────────────────────

interface Dirs {
  downloadsDir: string;
  dataDir: string;
}

const HISTORY_LIMIT = 250;
const PIN_ITERATIONS = 120_000;
const PIN_MIN_LENGTH = 4;

function defaultSettings(dirs: Dirs): AppSettings {
  return {
    locale: 'en',
    // Device-themed: always follow the OS light/dark (no theme picker).
    colorScheme: 'system',
    devLogLevel: 'info',
    prodLogLevel: null,
    bossKey: 'CommandOrControl+Shift+H',
    pinEnabled: false,
    notificationsEnabled: false,
    ageGateDob: null,
    rememberLogin: false,
    downloadFormat: 'cbz',
    downloadDir: dirs.downloadsDir,
    downloadQueue: { maxConcurrency: 2, throttleKbps: 0, maxRetries: 3, retryBaseDelaySec: 5 },
    reader: { mode: 'single', direction: 'rtl', fit: 'height', preloadPages: 4, showPageNumbers: true },
    filters: { ...DEFAULT_FILTER_SETTINGS },
    filterProfiles: [],
    activeFilterProfileId: null,
  };
}

const pickAgeGateDob = (v: unknown): AppSettings['ageGateDob'] => {
  if (!isRecord(v)) return null;
  const { month, day, year } = v;
  const ok =
    typeof month === 'number' && Number.isInteger(month) && month >= 1 && month <= 12 &&
    typeof day === 'number' && Number.isInteger(day) && day >= 1 && day <= 31 &&
    typeof year === 'number' && Number.isInteger(year) && year >= 1900 && year <= 2100;
  if (!ok) return null;
  const now = new Date();
  let age = now.getFullYear() - year;
  const monthDiff = now.getMonth() + 1 - month;
  if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < day)) age -= 1;
  return age >= 18 ? { month, day, year } : null;
};

function normaliseSettings(raw: unknown, dirs: Dirs): AppSettings {
  const s = isRecord(raw) ? raw : {};
  const d = defaultSettings(dirs);
  const q = isRecord(s.downloadQueue) ? s.downloadQueue : {};
  const r = isRecord(s.reader) ? s.reader : {};
  const f = isRecord(s.filters) ? s.filters : {};
  const num = (v: unknown, fb: number) =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fb;
  const logLevel = (v: unknown, fb: AppSettings['devLogLevel']) =>
    v === null
      ? null
      : typeof v === 'string' && (['error', 'warn', 'info', 'debug'] as const).includes(v as never)
        ? (v as AppSettings['devLogLevel'])
        : fb;
  const tagRefs = (v: unknown) =>
    Array.isArray(v)
      ? v.filter(
          (t): t is NhTag =>
            isRecord(t) && typeof t.id === 'number' && typeof t.type === 'string' && typeof t.name === 'string'
        )
      : [];
  return {
    locale: isSupportedLocale(s.locale) ? s.locale : d.locale,
    colorScheme:
      s.colorScheme === 'light' || s.colorScheme === 'system' ? s.colorScheme : d.colorScheme,
    devLogLevel: logLevel(s.devLogLevel, d.devLogLevel),
    prodLogLevel: logLevel(s.prodLogLevel, d.prodLogLevel),
    bossKey: typeof s.bossKey === 'string' && s.bossKey ? s.bossKey : d.bossKey,
    pinEnabled: s.pinEnabled === true,
    ageGateDob: pickAgeGateDob(s.ageGateDob),
    rememberLogin: s.rememberLogin === true,
    downloadFormat: s.downloadFormat === 'folder' ? 'folder' : d.downloadFormat,
    downloadDir: typeof s.downloadDir === 'string' && s.downloadDir ? s.downloadDir : d.downloadDir,
    downloadQueue: {
      maxConcurrency: num(q.maxConcurrency, d.downloadQueue.maxConcurrency),
      throttleKbps: num(q.throttleKbps, d.downloadQueue.throttleKbps),
      maxRetries: num(q.maxRetries, d.downloadQueue.maxRetries),
      retryBaseDelaySec: num(q.retryBaseDelaySec, d.downloadQueue.retryBaseDelaySec),
    },
    reader: {
      mode: r.mode === 'double' || r.mode === 'webtoon' ? r.mode : 'single',
      direction: r.direction === 'ltr' ? 'ltr' : 'rtl',
      fit: r.fit === 'width' || r.fit === 'original' ? r.fit : 'height',
      preloadPages: num(r.preloadPages, d.reader.preloadPages),
      showPageNumbers: r.showPageNumbers !== false,
    },
    filters: {
      hardHideBlacklisted: f.hardHideBlacklisted !== false,
      syncWithAccountBlacklist: f.syncWithAccountBlacklist !== false,
      excludedTags: tagRefs(f.excludedTags),
      requiredTags: tagRefs(f.requiredTags),
      blacklistTags: tagRefs(f.blacklistTags),
      blacklistExemptions: Array.isArray(f.blacklistExemptions)
        ? [...new Set(f.blacklistExemptions.filter((id): id is number => typeof id === 'number' && id > 0))]
        : [],
      requiredLanguage:
        f.requiredLanguage === 'english' || f.requiredLanguage === 'japanese' || f.requiredLanguage === 'chinese'
          ? f.requiredLanguage
          : 'all',
      excludedLanguages: Array.isArray(f.excludedLanguages)
        ? f.excludedLanguages.filter((l): l is 'english' | 'japanese' | 'chinese' =>
            l === 'english' || l === 'japanese' || l === 'chinese')
        : [],
      minPages: num(f.minPages, 0),
      maxPages: num(f.maxPages, 0),
      mutedKeywords: Array.isArray(f.mutedKeywords)
        ? f.mutedKeywords.filter((k): k is string => typeof k === 'string')
        : [],
    },
    filterProfiles: Array.isArray(s.filterProfiles)
      ? s.filterProfiles.filter(
          (p): p is AppSettings['filterProfiles'][number] =>
            isRecord(p) && typeof p.id === 'string' && typeof p.name === 'string' &&
            isRecord(p.filters) && typeof p.updatedAt === 'number'
        )
      : [],
    activeFilterProfileId: typeof s.activeFilterProfileId === 'string' ? s.activeFilterProfileId : null,
  };
}

function normaliseLibrary(raw: unknown): LibraryState {
  const s = isRecord(raw) ? raw : {};
  return {
    localFavorites: Array.isArray(s.localFavorites) ? s.localFavorites : [],
    history: Array.isArray(s.history) ? s.history : [],
    collections: Array.isArray(s.collections) ? s.collections : [],
    downloads: Array.isArray(s.downloads) ? s.downloads : [],
    ...(Array.isArray(s.pendingFavouriteRemovals)
      ? { pendingFavouriteRemovals: s.pendingFavouriteRemovals }
      : {}),
  };
}

// ── PIN (PBKDF2-SHA256 via WebCrypto; verifier lives in the secure store) ─

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}
function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
async function derivePin(pin: string, saltHex: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: hexToBytes(saltHex).buffer as ArrayBuffer, iterations: PIN_ITERATIONS, hash: 'SHA-256' },
    key,
    256
  );
  return new Uint8Array(bits);
}

// ── Bridge state ──────────────────────────────────────────────────────────

let dirsCache: Dirs | null = null;
async function getDirs(): Promise<Dirs> {
  if (dirsCache) return dirsCache;
  try {
    const [local, data] = await Promise.all([
      appLocalDataDir(),
      appDataDir().catch(() => appLocalDataDir()),
    ]);
    const [downloadsDir, dataDir] = await Promise.all([
      pathJoin(local, 'Downloads'),
      pathJoin(data, 'NHReader'),
    ]);
    dirsCache = { downloadsDir, dataDir };
  } catch {
    dirsCache = { downloadsDir: 'Downloads', dataDir: 'NHReader' };
  }
  return dirsCache;
}

let settingsState: AppSettings | null = null;
let libraryState: LibraryState | null = null;
let initPromise: Promise<void> | null = null;

let writeChain: Promise<void> = Promise.resolve();
function queuePersist(key: string, value: string): void {
  writeChain = writeChain
    .catch(() => undefined)
    .then(() => cachePut(key, value));
}

async function persistSettings(): Promise<void> {
  if (settingsState) queuePersist(SETTINGS_KEY, JSON.stringify(settingsState));
}
async function persistLibrary(): Promise<void> {
  if (libraryState) queuePersist(LIBRARY_KEY, JSON.stringify(libraryState));
}

function emitSettings(): void {
  if (settingsState) emit('settingsChanged', settingsState);
}
function emitLibrary(): void {
  if (libraryState) emit('libraryChanged', libraryState);
}

const allowedDirs = new Set<string>();
async function allowDir(dir: string): Promise<void> {
  if (!dir || allowedDirs.has(dir)) return;
  allowedDirs.add(dir);
  await invoke('fs_allow_dir', { path: dir }).catch(() => undefined);
}

let bossKeyAccel: string | null = null;
function toAccelerator(key: string): string | null {
  const parts = key.split('+').map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const mapped = parts.map((part) => {
    const p = part.toLowerCase();
    if (p === 'commandorcontrol' || p === 'cmdorctrl' || p === 'ctrl' || p === 'control') return 'CmdOrCtrl';
    if (p === 'command' || p === 'cmd' || p === 'meta' || p === 'super' || p === 'win') return 'Meta';
    if (p === 'shift') return 'Shift';
    if (p === 'alt' || p === 'option') return 'Alt';
    if (p.length === 1) return p.toUpperCase();
    return part.length <= 12 ? part[0].toUpperCase() + part.slice(1) : part;
  });
  return mapped.join('+');
}

async function applyBossKey(): Promise<void> {
  const target = settingsState ? toAccelerator(settingsState.bossKey) : null;
  if (target === bossKeyAccel) return;
  if (bossKeyAccel) {
    await unregisterShortcut(bossKeyAccel).catch(() => undefined);
    bossKeyAccel = null;
  }
  if (!target) return;
  try {
    await registerShortcut(target, () => emit('bossKey', undefined));
    bossKeyAccel = target;
  } catch {
    // Registration can fail (already taken / unsupported on mobile) — the
    // in-app keybinding path still covers the boss screen.
  }
}

// ── Auth ──────────────────────────────────────────────────────────────────

interface VaultPayload {
  method: 'none' | 'apikey';
  apiKey?: string;
}
let vault: VaultPayload = { method: 'none' };
let authUser: NhUserProfile | null = null;
let accountBlacklistIds: number[] = [];

function authHeader(): string | null {
  return vault.method === 'apikey' && vault.apiKey ? `Key ${vault.apiKey}` : null;
}
function getAuthState(): AuthState {
  return {
    isAuthenticated: Boolean(authHeader()),
    method: vault.method,
    user: authUser,
    accountBlacklistIds: [...accountBlacklistIds],
  };
}
function emitAuth(): void {
  emit('authChanged', getAuthState());
}
function setAccountBlacklistIds(ids: number[]): void {
  accountBlacklistIds = [...new Set(ids.filter((n) => typeof n === 'number' && n > 0))];
  emitAuth();
}

// ── HTTP (plugin-http) ────────────────────────────────────────────────────

export class CloudflareChallengeError extends Error {
  constructor() {
    super('Cloudflare challenge — nhentai.net served a verification page instead of data. Please try again in a moment.');
    this.name = 'CloudflareChallengeError';
  }
}

const MAX_RATE_RETRY_SEC = 8;

async function requestJson<T>(
  endpoint: string,
  init: { method?: string; body?: string } = {},
  allowRateRetry = true
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Referer: 'https://nhentai.net/',
    'User-Agent': typeof navigator !== 'undefined' ? navigator.userAgent : '',
  };
  const auth = authHeader();
  if (auth) headers.Authorization = auth;
  if (init.body) headers['Content-Type'] = 'application/json';

  const res = await httpFetch(`${BASE_API}${endpoint}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body,
  });
  const contentType = res.headers.get('content-type') ?? '';
  const cfMitigated = res.headers.get('cf-mitigated') ?? '';
  const bodyText = res.status === 204 ? '' : await res.text().catch(() => '');

  if ((res.status === 403 || res.status === 503) && (cfMitigated.includes('challenge') || contentType.includes('text/html'))) {
    throw new CloudflareChallengeError();
  }
  if (res.status === 429 && allowRateRetry) {
    const declared = Number(res.headers.get('retry-after'));
    const seconds = Math.min(MAX_RATE_RETRY_SEC, Math.max(1, Number.isFinite(declared) ? declared : 2));
    await new Promise((r) => setTimeout(r, seconds * 1000));
    return requestJson<T>(endpoint, init, false);
  }
  if (!res.ok) {
    throw new Error(`nhentai API ${res.status}: ${bodyText.slice(0, 200)}`);
  }
  if (res.status === 204 || !bodyText) return undefined as T;
  return JSON.parse(bodyText) as T;
}

async function fetchImageBytes(urls: string[]): Promise<Uint8Array> {
  let lastError: unknown = new Error('No mirror URLs provided');
  for (const url of urls) {
    try {
      const res = await httpFetch(url, { headers: { Referer: 'https://nhentai.net/' } });
      if (res.ok) return new Uint8Array(await res.arrayBuffer());
      lastError = new Error(`HTTP ${res.status} from ${url}`);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

// ── Two-tier API cache (memory + SQLite cache store), SWR + dedupe ───────

interface Ttl {
  memoryTtlMs: number;
  diskTtlMs: number;
}
const TTL_POPULAR: Ttl = { memoryTtlMs: 10 * 60_000, diskTtlMs: 6 * 60 * 60_000 };
const TTL_LIST: Ttl = { memoryTtlMs: 10 * 60_000, diskTtlMs: 6 * 60 * 60_000 };
const TTL_GALLERY: Ttl = { memoryTtlMs: 30 * 60_000, diskTtlMs: 7 * 24 * 60 * 60_000 };
const TTL_RELATED: Ttl = { memoryTtlMs: 30 * 60_000, diskTtlMs: 24 * 60 * 60_000 };
const TTL_TAGS: Ttl = { memoryTtlMs: 30 * 60_000, diskTtlMs: 7 * 24 * 60 * 60_000 };
const TTL_ACCOUNT: Ttl = { memoryTtlMs: 10 * 60_000, diskTtlMs: 60 * 60_000 };

interface CacheEnvelope {
  v: unknown;
  memExp: number;
  diskExp: number;
}
const memCache = new Map<string, CacheEnvelope>();
const cacheBytes = new Map<string, number>();
let cacheIndexLoaded = false;
const inflight = new Map<string, Promise<unknown>>();
const forceKeys = new Set<string>();
const forcePrefixes = new Set<string>();
const lastRevalidateAt = new Map<string, number>();
const revalidating = new Set<string>();

async function loadCacheIndex(): Promise<void> {
  if (cacheIndexLoaded) return;
  cacheIndexLoaded = true;
  const raw = await cacheGet(API_CACHE_INDEX_KEY);
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw) as { bytes?: Record<string, number> };
    if (parsed.bytes) for (const [k, v] of Object.entries(parsed.bytes)) cacheBytes.set(k, v);
  } catch {
    // Corrupt index — stats refill as entries are rewritten.
  }
}
let indexTimer: ReturnType<typeof setTimeout> | undefined;
function persistCacheIndex(): void {
  if (indexTimer) clearTimeout(indexTimer);
  indexTimer = setTimeout(() => {
    queuePersist(API_CACHE_INDEX_KEY, JSON.stringify({ bytes: Object.fromEntries(cacheBytes) }));
  }, 500);
}

function scopeKey(): string {
  return hashPart(String(authUser?.id ?? 0));
}

async function readEntry(key: string): Promise<CacheEnvelope | null> {
  const mem = memCache.get(key);
  if (mem) return mem;
  await loadCacheIndex();
  const raw = await cacheGet(API_CACHE_PREFIX + key);
  if (!raw) return null;
  try {
    const env = JSON.parse(raw) as CacheEnvelope;
    memCache.set(key, env);
    return env;
  } catch {
    return null;
  }
}

function isForced(key: string): boolean {
  if (forceKeys.has(key)) return true;
  for (const prefix of forcePrefixes) if (key.startsWith(prefix)) return true;
  return false;
}

async function writeEntry(key: string, value: unknown, ttl: Ttl): Promise<void> {
  const now = Date.now();
  const env: CacheEnvelope = { v: value, memExp: now + ttl.memoryTtlMs, diskExp: now + ttl.diskTtlMs };
  memCache.set(key, env);
  const json = JSON.stringify(env);
  cacheBytes.set(key, json.length);
  persistCacheIndex();
  await cachePut(API_CACHE_PREFIX + key, json).catch(() => undefined);
}

async function cachedCall<T>(
  key: string,
  ttl: Ttl,
  producer: () => Promise<T>,
  shouldCache: (result: T) => boolean = () => true
): Promise<T> {
  const forced = isForced(key);
  const entry = forced ? null : await readEntry(key);
  const now = Date.now();
  if (entry && now < entry.diskExp) {
    if (now < entry.memExp) return entry.v as T;
    // Stale-while-revalidate: serve now, refresh this entry in background
    // (throttled to one attempt per memory-TTL window per key).
    const last = lastRevalidateAt.get(key) ?? 0;
    if (now - last >= ttl.memoryTtlMs && !revalidating.has(key)) {
      lastRevalidateAt.set(key, now);
      revalidating.add(key);
      void (async () => {
        try {
          const result = await producer();
          if (shouldCache(result)) {
            await writeEntry(key, result, ttl);
            forceKeys.delete(key);
          }
        } catch {
          // Keep serving the stale copy.
        } finally {
          revalidating.delete(key);
        }
      })();
    }
    return entry.v as T;
  }

  const pending = inflight.get(key);
  if (pending) return pending as Promise<T>;
  const promise = (async () => {
    try {
      const result = await producer();
      if (shouldCache(result)) {
        await writeEntry(key, result, ttl);
        forceKeys.delete(key);
      }
      return result;
    } catch (err) {
      const stale = entry ?? (await readEntry(key));
      if (stale) return stale.v as T;
      throw err;
    }
  })().finally(() => {
    inflight.delete(key);
  });
  inflight.set(key, promise);
  return promise;
}

function getCdnConfig(): NhCdnConfig {
  return DEFAULT_CDN_CONFIG;
}

// ── Tag registry (persisted per-id in the cache store) ────────────────────

const tagMem = new Map<number, NhTag>();

async function cachedTag(id: number): Promise<NhTag | null> {
  const mem = tagMem.get(id);
  if (mem) return mem;
  const raw = await cacheGet(TAG_PREFIX + String(id));
  if (!raw) return null;
  try {
    const tag = JSON.parse(raw) as NhTag;
    if (tag && typeof tag.id === 'number' && tag.name?.trim() && tag.slug?.trim() && tag.type?.trim()) {
      tagMem.set(id, tag);
      return tag;
    }
  } catch {
    // malformed — treated as absent
  }
  return null;
}

async function rememberTags(tags: readonly NhTag[]): Promise<void> {
  const valid = tags.filter(
    (t) => t && typeof t.id === 'number' && t.id > 0 && t.name?.trim() && t.slug?.trim() && t.type?.trim()
  );
  for (let i = 0; i < valid.length; i += 200) {
    const chunk = valid.slice(i, i + 200);
    await Promise.all(
      chunk.map(async (tag) => {
        const existing = tagMem.get(tag.id) ?? (await cachedTag(tag.id));
        const merged: NhTag = existing
          ? {
              ...existing,
              ...tag,
              url: typeof tag.url === 'string' && tag.url.trim() ? tag.url : existing.url,
              count: typeof tag.count === 'number' ? tag.count : existing.count,
            }
          : tag;
        tagMem.set(tag.id, merged);
        await cachePut(TAG_PREFIX + String(tag.id), JSON.stringify(merged)).catch(() => undefined);
      })
    );
    await yieldTurn();
  }
}

// ── Catalog API (direct /api/v2 over plugin-http) ─────────────────────────

function normaliseListResponse(body: NhGalleryListResponse): NhGalleryListResponse {
  const cdn = getCdnConfig();
  return { ...body, result: toList(body).map((g) => enrichSummaryUrls(g, cdn)) };
}

async function apiGetPopular(): Promise<NhGallerySummary[]> {
  return cachedCall('popular', TTL_POPULAR, async () => {
    const data = await requestJson<NhGallerySummary[] | NhGalleryListResponse>('/galleries/popular');
    return toList(data).map((g) => enrichSummaryUrls(g, getCdnConfig()));
  });
}

async function apiGetLatest(page = 1): Promise<NhGalleryListResponse> {
  const cleanPage = Math.max(1, page);
  return cachedCall(`latest:${cleanPage}`, TTL_LIST, async () =>
    normaliseListResponse(await requestJson<NhGalleryListResponse>(`/galleries?page=${cleanPage}`))
  );
}

async function apiSearch(query: string, sort: NhSortOrder = 'date', page = 1): Promise<NhGalleryListResponse> {
  const clean = query.trim();
  if (!clean) return apiGetLatest(page);
  const cleanPage = Math.max(1, page);
  return cachedCall(`search:${clean}:${sort}:${cleanPage}`, TTL_LIST, async () =>
    normaliseListResponse(
      await requestJson<NhGalleryListResponse>(
        `/search?${new URLSearchParams({ query: clean, sort, page: String(cleanPage) }).toString()}`
      )
    )
  );
}

async function apiGetTagged(tagId: number, sort: NhSortOrder = 'date', page = 1): Promise<NhGalleryListResponse> {
  const cleanPage = Math.max(1, page);
  return cachedCall(`tagged:${tagId}:${sort}:${cleanPage}`, TTL_LIST, async () => {
    const tag = await cachedTag(tagId);
    if (!tag?.url) {
      throw new Error(`tag not in local catalogue: ${tagId} (open any gallery/tag page to harvest it, or use a slug link)`);
    }
    return normaliseListResponse(
      await requestJson<NhGalleryListResponse>(
        `/galleries/tagged?${new URLSearchParams({ tag_id: String(tagId), sort, page: String(cleanPage) }).toString()}`
      )
    );
  });
}

async function apiGetTaggedBySlug(slug: string, sort: NhSortOrder = 'date', page = 1): Promise<NhGalleryListResponse> {
  const cleanSlug = slug.trim().toLowerCase();
  const cleanPage = Math.max(1, page);
  return cachedCall(`tagged-slug:${cleanSlug}:${sort}:${cleanPage}`, TTL_LIST, async () => {
    const tag = await requestJson<NhTag>(`/tags/tag/${encodeURIComponent(cleanSlug)}`);
    await rememberTags([tag]);
    return normaliseListResponse(
      await requestJson<NhGalleryListResponse>(
        `/galleries/tagged?${new URLSearchParams({ tag_id: String(tag.id), sort, page: String(cleanPage) }).toString()}`
      )
    );
  });
}

type GalleryPayload = NhGalleryDetail & { related?: NhGallerySummary[] };

async function loadGalleryRaw(id: number): Promise<GalleryPayload> {
  return cachedCall(`gallery-web:${id}`, TTL_GALLERY, async () => {
    const payload = await requestJson<GalleryPayload>(`/galleries/${id}`);
    await rememberTags(payload.tags ?? []);
    return payload;
  });
}

async function apiGetGallery(id: number): Promise<NhGalleryDetail> {
  return cachedCall(`gallery:${id}:${scopeKey()}`, TTL_GALLERY, async () => {
    const [raw, favStatus] = await Promise.all([
      loadGalleryRaw(id),
      authHeader()
        ? requestJson<{ favorited?: boolean }>(`/galleries/${id}/favorite`).catch(() => null)
        : Promise.resolve(null),
    ]);
    return enrichDetailUrls(
      { ...raw, is_favorited: favStatus ? Boolean(favStatus.favorited) : raw.is_favorited },
      getCdnConfig()
    );
  });
}

async function apiGetRelated(id: number): Promise<NhGallerySummary[]> {
  return cachedCall(`related:${id}`, TTL_RELATED, async () => {
    const raw = await loadGalleryRaw(id);
    return (raw.related ?? []).map((g) => enrichSummaryUrls(g, getCdnConfig()));
  });
}

async function apiGetRandom(): Promise<NhGalleryDetail> {
  try {
    // Official shape (verified live): the random endpoint returns ONLY
    // the gallery id — {"id": 163411} — so fetch that gallery's detail.
    // (Falling back to page 1 of Latest instead would make every
    // filter-retry draw from the same 25 items and can exhaust the
    // retry budget without navigating.)
    const data = await requestJson<GalleryPayload>('/galleries/random');
    if (data && typeof data.id === 'number' && Array.isArray(data.pages)) {
      await rememberTags(data.tags ?? []);
      return enrichDetailUrls(data, getCdnConfig());
    }
    if (data && typeof data.id === 'number') {
      return apiGetGallery(data.id);
    }
    throw new Error('random endpoint returned no gallery');
  } catch (err) {
    if (err instanceof CloudflareChallengeError) throw err;
    const latest = await apiGetLatest(1);
    const pick = latest.result[Math.floor(Math.random() * latest.result.length)];
    if (!pick) throw err;
    return apiGetGallery(pick.id);
  }
}

const autocompleteMemo = new Map<string, { at: number; tags: NhTag[] }>();

async function apiAutocompleteTags(query: string, type: NhTagType | null = null, limit = 15): Promise<NhTag[]> {
  const cleanLimit = Math.min(50, Math.max(1, limit));
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const memoKey = `${type ?? ''}:${needle}:${cleanLimit}`;
  const hit = autocompleteMemo.get(memoKey);
  if (hit && Date.now() - hit.at < 60_000) return hit.tags;
  try {
    const data = await requestJson<NhTag[] | { result?: NhTag[] }>('/tags/search', {
      method: 'POST',
      body: JSON.stringify({ limit: Math.max(cleanLimit, 10), query: needle, ...(type ? { type } : {}) }),
    });
    const tags = toList(data);
    void rememberTags(tags);
    const result = tags.filter((t) => !type || t.type === type).slice(0, cleanLimit);
    if (autocompleteMemo.size > 200) autocompleteMemo.clear();
    autocompleteMemo.set(memoKey, { at: Date.now(), tags: result });
    return result;
  } catch {
    return [];
  }
}

async function apiGetTagsByType(tagType: NhTagType, sort: 'popular' | 'name' = 'popular', page = 1): Promise<NhTag[]> {
  const cleanPage = Math.max(1, page);
  return cachedCall(`tags:${tagType}:${sort}:${cleanPage}`, TTL_TAGS, async () => {
    const data = await requestJson<NhTag[] | { result?: NhTag[] }>(
      `/tags/${tagType}?sort=${sort}&page=${cleanPage}`
    );
    const tags = toList(data);
    await rememberTags(tags);
    return tags;
  });
}

async function apiGetTagsByIds(ids: number[]): Promise<NhTag[]> {
  const clean = [...new Set(ids.filter((n) => n > 0))].slice(0, 100);
  if (clean.length === 0) return [];
  const byId = new Map<number, NhTag>();
  for (const id of clean) {
    const hit = await cachedTag(id);
    if (hit) byId.set(id, hit);
  }
  const missing = clean.filter((id) => !byId.has(id));
  if (missing.length > 0) {
    try {
      const data = await requestJson<NhTag[] | { result?: NhTag[] }>(`/tags/ids?ids=${missing.join(',')}`);
      const tags = toList(data);
      await rememberTags(tags);
      for (const tag of tags) {
        if (tag && typeof tag.id === 'number') byId.set(tag.id, tagMem.get(tag.id) ?? tag);
      }
    } catch {
      // Resolution is best-effort: unresolved ids stay omitted.
    }
  }
  return clean.flatMap((id) => {
    const tag = byId.get(id);
    return tag ? [tag] : [];
  });
}

async function apiGetCurrentUser(): Promise<NhUserProfile | null> {
  try {
    return await requestJson<NhUserProfile>('/user');
  } catch {
    return null;
  }
}

async function apiGetFavorites(page = 1, query = ''): Promise<NhGalleryListResponse> {
  const cleanQuery = query.trim();
  return cachedCall(`favs:${scopeKey()}:${page}:${cleanQuery}`, TTL_ACCOUNT, async () => {
    const qs = new URLSearchParams({ page: String(Math.max(1, page)) });
    if (cleanQuery) qs.set('q', cleanQuery);
    return normaliseListResponse(await requestJson<NhGalleryListResponse>(`/favorites?${qs.toString()}`));
  });
}

async function apiToggleFavorite(galleryId: number, favorite: boolean): Promise<boolean> {
  await requestJson(`/galleries/${galleryId}/favorite`, { method: favorite ? 'POST' : 'DELETE' });
  forceKeys.add(`gallery:${galleryId}:${scopeKey()}`);
  forcePrefixes.add(`favs:${scopeKey()}:`);
  return favorite;
}

async function apiGetAccountBlacklistIds(): Promise<number[]> {
  try {
    const ids = await cachedCall(`blacklist-ids:${scopeKey()}`, TTL_ACCOUNT, async () => {
      const raw = await requestJson<{ ids?: number[] } | number[]>('/blacklist/ids');
      return Array.isArray(raw) ? raw : raw.ids ?? [];
    });
    setAccountBlacklistIds(ids);
    return ids;
  } catch {
    return [];
  }
}

async function apiGetAccountBlacklistTags(): Promise<NhTag[]> {
  const tags = await cachedCall(`blacklist-tags:${scopeKey()}`, TTL_ACCOUNT, async () => {
    const raw = await requestJson<{ tags?: NhTag[]; result?: NhTag[] } | NhTag[]>('/blacklist');
    return Array.isArray(raw) ? raw : raw.tags ?? raw.result ?? [];
  });
  setAccountBlacklistIds(tags.map((t) => t.id));
  return tags;
}

async function apiUpdateAccountBlacklist(added: number[], removed: number[]): Promise<number[]> {
  await requestJson('/blacklist', {
    method: 'POST',
    body: JSON.stringify({ added, removed }),
  });
  forceKeys.add(`blacklist-ids:${scopeKey()}`);
  forceKeys.add(`blacklist-tags:${scopeKey()}`);
  return apiGetAccountBlacklistIds();
}

// ── Feed engine (exact disjoint UI-page slicing over upstream pages) ──────

interface ScopePool {
  orderedIds: number[];
  seenIds: Set<number>;
  itemsById: Map<number, NhGallerySummary>;
  nextUpstreamPage: number;
  totalUpstreamPages: number;
  upstreamPerPage: number;
  exhausted: boolean;
  hiddenTotal: number;
  lock: Promise<void>;
}
const MAX_SCOPES = 32;
const MAX_UPSTREAM_PAGES_PER_TURN = 8;
const feedPools = new Map<string, ScopePool>();

function feedScopeKey(
  kind: NhFeedPageRequest['kind'],
  shapedQuery: string,
  tagId: number,
  slug: string,
  sort: NhSortOrder,
  filters: FilterSettings,
  blacklistIds: number[],
  userId: number
): string {
  return JSON.stringify({
    kind,
    shapedQuery,
    tagId,
    slug,
    sort,
    userId,
    hardHideBlacklisted: filters.hardHideBlacklisted,
    syncWithAccountBlacklist: filters.syncWithAccountBlacklist,
    requiredLanguage: filters.requiredLanguage,
    excludedLanguages: [...(filters.excludedLanguages ?? [])].sort(),
    minPages: filters.minPages,
    maxPages: filters.maxPages,
    requiredTags: (filters.requiredTags ?? []).map((t) => t.id).sort((a, b) => a - b),
    excludedTags: (filters.excludedTags ?? []).map((t) => t.id).sort((a, b) => a - b),
    blacklistTags: (filters.blacklistTags ?? []).map((t) => t.id).sort((a, b) => a - b),
    blacklistExemptions: [...(filters.blacklistExemptions ?? [])].sort((a, b) => a - b),
    mutedKeywords: [...(filters.mutedKeywords ?? [])].sort(),
    blacklistIds: [...blacklistIds].sort((a, b) => a - b),
  });
}

function getOrCreatePool(scopeKey: string): ScopePool {
  const existing = feedPools.get(scopeKey);
  if (existing) {
    feedPools.delete(scopeKey);
    feedPools.set(scopeKey, existing);
    return existing;
  }
  if (feedPools.size >= MAX_SCOPES) {
    const oldest = feedPools.keys().next().value;
    if (oldest !== undefined) feedPools.delete(oldest);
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
  feedPools.set(scopeKey, created);
  return created;
}

async function runLocked<T>(pool: ScopePool, fn: () => Promise<T>): Promise<T> {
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

function invalidateListCache(): void {
  for (const prefix of ['latest:', 'search:', 'tagged:']) forcePrefixes.add(prefix);
  forceKeys.add('popular');
}

async function apiGetFeedPage(req: NhFeedPageRequest): Promise<NhFeedPageResponse> {
  const page = Math.max(1, Math.floor(req.page || 1));
  const pageSize = Math.max(1, Math.min(60, Math.floor(req.pageSize || 32)));
  const sort: NhSortOrder = req.sort ?? 'date';
  const tagId = Math.max(0, Math.floor(req.tagId ?? 0));
  const rawQuery = (req.query ?? '').trim();
  const effectiveKind: NhFeedPageRequest['kind'] =
    req.kind === 'search' && !rawQuery && sort === 'date' ? 'latest' : req.kind;
  const shapedQuery =
    effectiveKind === 'search'
      ? buildSearchQuery(rawQuery, req.filters)
      : effectiveKind === 'latest'
        ? buildSearchQuery('', req.filters)
        : '';
  const blacklistIds = accountBlacklistIds;
  const userId = authUser?.id ?? 0;
  const slug = (req.slug ?? '').trim();
  const scopeKey = feedScopeKey(effectiveKind, shapedQuery, tagId, slug, sort, req.filters, blacklistIds, userId);

  if (req.forceRefresh) {
    feedPools.delete(scopeKey);
    invalidateListCache();
  }
  const pool = getOrCreatePool(scopeKey);

  return runLocked(pool, async () => {
    const start = (page - 1) * pageSize;
    const end = page * pageSize;
    let fetchedUpstreamPages = 0;

    const fetchUpstream = (upstreamPage: number): Promise<NhGalleryListResponse> => {
      if (effectiveKind === 'latest') {
        return shapedQuery ? apiSearch(shapedQuery, 'date', upstreamPage) : apiGetLatest(upstreamPage);
      }
      if (effectiveKind === 'search') return apiSearch(shapedQuery, sort, upstreamPage);
      return slug && !tagId ? apiGetTaggedBySlug(slug, sort, upstreamPage) : apiGetTagged(tagId, sort, upstreamPage);
    };

    while (pool.orderedIds.length < end && !pool.exhausted && fetchedUpstreamPages < MAX_UPSTREAM_PAGES_PER_TURN) {
      const upstreamPage = pool.nextUpstreamPage;
      let res: NhGalleryListResponse;
      try {
        res = await fetchUpstream(upstreamPage);
      } catch (err) {
        if (pool.orderedIds.length <= start) throw err;
        break;
      }
      fetchedUpstreamPages += 1;
      pool.nextUpstreamPage = upstreamPage + 1;
      pool.totalUpstreamPages = Math.max(1, res.num_pages ?? upstreamPage);
      if (typeof res.per_page === 'number' && res.per_page > 0) pool.upstreamPerPage = res.per_page;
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
      if (pool.nextUpstreamPage > pool.totalUpstreamPages) pool.exhausted = true;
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
      : Math.max(page + (hasNext ? 1 : 0), Math.ceil((pool.totalUpstreamPages * pool.upstreamPerPage) / pageSize));

    return { items, page, pageSize, totalPages, hasNext, hiddenCount: pool.hiddenTotal, fetchedUpstreamPages };
  });
}

// ── Local CBZ packer (manual fast path) ───────────────────────────────
// Per-page parallel fetching is faster in practice than the single-
// stream bulk transfer, but nhentai advises against manual downloading
// for rate-limit reasons — so the manager tries manual first (modest
// concurrency + shared throttle + mirror fallthrough + backoff) and
// falls back to the official bulk endpoint on failure (see
// executeJob). Packing streams chunk-by-chunk to disk with yields.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

interface CbzEntry {
  name: string;
  data: Uint8Array;
}

const pageFileName = (pageNumber: number, ext: string) =>
  `${String(pageNumber).padStart(4, '0')}.${ext}`;

/**
 * Stream-pack entries to disk (STORE mode). Chunked with event-loop
 * yields so packing never locks the UI thread. Returns archive size.
 */
async function packCbzToFile(outputPath: string, entries: CbzEntry[]): Promise<number> {
  if (entries.length === 0) throw new Error('Cannot write a CBZ archive with no entries.');
  const central: Uint8Array[] = [];
  let offset = 0;
  const enc = new TextEncoder();
  const handle = await openFile(outputPath, { create: true, write: true, truncate: true });
  try {
    for (let entryIndex = 0; entryIndex < entries.length; entryIndex++) {
      const entry = entries[entryIndex];
      if (entryIndex > 0 && entryIndex % 8 === 0) await yieldTurn();
      const name = entry.name.replace(/\\/g, '/');
      const nameBuf = enc.encode(name);
      const crc = crc32(entry.data);
      const size = entry.data.length;

      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true);
      local.setUint16(8, 0, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, size, true);
      local.setUint32(22, size, true);
      local.setUint16(26, nameBuf.length, true);
      await handle.write(new Uint8Array(local.buffer));
      await handle.write(nameBuf);
      await handle.write(entry.data);

      const cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true);
      cen.setUint16(4, 20, true);
      cen.setUint16(6, 20, true);
      cen.setUint16(8, 0x0800, true);
      cen.setUint16(10, 0, true);
      cen.setUint32(16, crc, true);
      cen.setUint32(20, size, true);
      cen.setUint32(24, size, true);
      cen.setUint16(28, nameBuf.length, true);
      cen.setUint32(42, offset, true);
      central.push(new Uint8Array(cen.buffer), nameBuf);
      offset += 30 + nameBuf.length + size;
    }
    let centralSize = 0;
    for (const chunk of central) {
      await handle.write(chunk);
      centralSize += chunk.length;
    }
    const eocd = new DataView(new ArrayBuffer(22));
    eocd.setUint32(0, 0x06054b50, true);
    eocd.setUint16(8, entries.length, true);
    eocd.setUint16(10, entries.length, true);
    eocd.setUint32(12, centralSize, true);
    eocd.setUint32(16, offset, true);
    await handle.write(new Uint8Array(eocd.buffer));
    return offset + centralSize + 22;
  } finally {
    await handle.close().catch(() => undefined);
  }
}

// ── Bulk download (nhentai official endpoint) + ZIP/CBZ reader ──
// Downloads use nhentai's own bulk endpoint (OpenAPI:
// POST /galleries/{id}/download?format=zip|cbz returns a short-lived
// {url, expires_at}) instead of fetching every page and packing a CBZ
// locally. The archive streams to disk chunk-by-chunk (throttled,
// cancellable, yields to the event loop); folder downloads extract
// the bulk ZIP. Offline reading parses the same archives.

/** Issue a fresh short-lived bulk-download URL for a gallery. */
async function issueBulkDownloadUrl(galleryId: number, format: 'zip' | 'cbz'): Promise<string> {
  const reply = await requestJson<{ url: string; expires_at: number }>(
    `/galleries/${galleryId}/download?format=${format}`,
    { method: 'POST' }
  );
  if (!reply?.url) throw new Error('nhentai returned no download URL.');
  return reply.url;
}

/**
 * Stream a bulk archive URL to destPath. Chunked writes with throttle
 * pacing and cooperative cancellation; progress emits are rate-limited
 * (≤1 per 250ms) so the UI thread stays free. Returns bytes written.
 */
async function streamBulkToFile(
  job: DownloadJob,
  url: string,
  destPath: string,
  totalPages: number,
  startedAt: number
): Promise<number> {
  const res = await httpFetch(url, { headers: { Referer: 'https://nhentai.net/' } });
  if (!res.ok) throw new Error(`bulk download HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length') ?? 0) || 0;
  if (!res.body) throw new Error('bulk download returned no body.');
  const reader = res.body.getReader();
  const handle = await openFile(destPath, { create: true, write: true, truncate: true });
  let received = 0;
  let lastEmit = 0;
  try {
    for (;;) {
      if (job.cancelled) {
        await reader.cancel().catch(() => undefined);
        throw new Error('cancelled');
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      await handle.write(value);
      received += value.length;
      await applyThrottle(value.length);
      const now = Date.now();
      if (now - lastEmit >= 250) {
        lastEmit = now;
        job.progress.completedPages = total > 0 ? Math.min(totalPages, Math.round((received / total) * totalPages)) : job.progress.completedPages;
        job.progress.speedBps = Math.round(received / Math.max(0.2, (now - startedAt) / 1000));
        emitProgress(job.progress);
      }
    }
  } finally {
    await handle.close().catch(() => undefined);
  }
  if (job.cancelled) {
    await remove(destPath).catch(() => undefined);
    throw new Error('cancelled');
  }
  return received;
}

interface CbzIndexEntry {
  name: string;
  method: number;
  compressedSize: number;
  localOffset: number;
}

function isSafeEntryName(name: string): boolean {
  if (!name || name.endsWith('/') || name.includes('..') || name.startsWith('__MACOSX/')) return false;
  return true;
}

function blobUrlFor(data: Uint8Array, mime: string): string {
  const copy = new Uint8Array(data.length);
  copy.set(data);
  return URL.createObjectURL(new Blob([copy], { type: mime }));
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data.buffer as ArrayBuffer]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function parseZipIndex(archive: Uint8Array): CbzIndexEntry[] {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const EOCD_MIN = 22;
  const tailLen = Math.min(archive.length, 65_557);
  const tailStart = archive.length - tailLen;
  let eocdPos = -1;
  for (let i = tailLen - EOCD_MIN; i >= 0; i--) {
    if (view.getUint32(tailStart + i, true) === 0x06054b50) {
      eocdPos = tailStart + i;
      break;
    }
  }
  if (eocdPos < 0) throw new Error('Invalid ZIP archive (missing End of Central Directory).');
  const total = view.getUint16(eocdPos + 10, true);
  const cdOffset = view.getUint32(eocdPos + 16, true);

  const entries: CbzIndexEntry[] = [];
  const dec = new TextDecoder();
  let pos = cdOffset;
  for (let i = 0; i < total && pos + 46 <= archive.length; i++) {
    if (view.getUint32(pos, true) !== 0x02014b50) break;
    const method = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = dec.decode(archive.subarray(pos + 46, pos + 46 + nameLen)).replace(/\\/g, '/');
    pos += 46 + nameLen + extraLen + commentLen;
    if (isSafeEntryName(name) && IMAGE_EXT_RE.test(name)) {
      entries.push({ name, method, compressedSize, localOffset });
    }
  }
  entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  return entries;
}

async function zipEntryData(archive: Uint8Array, entry: CbzIndexEntry): Promise<Uint8Array | null> {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  if (view.getUint32(entry.localOffset, true) !== 0x04034b50) return null;
  const nameLen = view.getUint16(entry.localOffset + 26, true);
  const extraLen = view.getUint16(entry.localOffset + 28, true);
  const dataStart = entry.localOffset + 30 + nameLen + extraLen;
  const raw = archive.subarray(dataStart, dataStart + entry.compressedSize);
  return entry.method === 0 ? raw : entry.method === 8 ? await inflateRaw(raw) : null;
}

async function cbzPageBlobs(archive: Uint8Array): Promise<string[]> {
  const entries = parseZipIndex(archive);
  const urls: string[] = [];
  for (const entry of entries) {
    const data = await zipEntryData(archive, entry);
    if (!data) continue;
    urls.push(blobUrlFor(data, mimeFromName(entry.name)));
    await yieldTurn();
  }
  return urls;
}

// ── Downloads ─────────────────────────────────────────────────────────────

interface DownloadJob {
  gallery: NhGalleryDetail;
  format: DownloadFormat;
  progress: DownloadProgress;
  cancelled: boolean;
  retryTimer?: ReturnType<typeof setTimeout>;
}

/** Pages fetched in parallel within one manual-path job. */
const PAGE_CONCURRENCY = 3;
const jobs = new Map<number, DownloadJob>();

// ── Persistent download queue ─────────────────────────────────────────────
// NH downloads ARE the deliverable (CBZ/folder in the download dir), so
// unlike the LZ sidecar approach the queue itself persists: active jobs
// (gallery snapshot + progress) are snapshotted to the store on every
// transition (debounced) and restored on launch — interrupted jobs
// requeue, errored jobs stay errored for manual retry, completed jobs
// drop out (their library record already persists completion).

const QUEUE_KEY = 'nh.download-queue.v1';
let queuePersistTimer: ReturnType<typeof setTimeout> | undefined;

function persistQueueNow(): void {
  const snapshot = [...jobs.values()]
    .filter((j) => j.progress.status !== 'completed' && j.progress.status !== 'cancelled')
    .map((j) => ({ gallery: j.gallery, format: j.format, progress: j.progress }));
  queuePersist(QUEUE_KEY, JSON.stringify(snapshot));
}

function schedulePersistQueue(): void {
  if (queuePersistTimer) return;
  queuePersistTimer = setTimeout(() => {
    queuePersistTimer = undefined;
    persistQueueNow();
  }, 300);
}

async function restoreQueue(): Promise<void> {
  const raw = await cacheGet(QUEUE_KEY);
  if (!raw) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return;
  }
  if (!Array.isArray(parsed)) return;
  for (const entry of parsed) {
    if (!isRecord(entry)) continue;
    const gallery = entry.gallery as NhGalleryDetail | undefined;
    const format = (entry.format === 'folder' ? 'folder' : 'cbz') as DownloadFormat;
    const progress = entry.progress as DownloadProgress | undefined;
    if (!gallery || typeof gallery.id !== 'number' || !Array.isArray(gallery.pages) || !progress) continue;
    if (progress.status === 'completed' || progress.status === 'cancelled') continue;
    const restored: DownloadProgress = {
      ...progress,
      status: progress.status === 'error' ? 'error' : 'queued',
      completedPages: progress.status === 'error' ? progress.completedPages : 0,
      speedBps: 0,
      nextRetryAt: undefined,
    };
    jobs.set(gallery.id, { gallery, format, progress: restored, cancelled: false });
    if (restored.status === 'queued') pendingQueue.push(gallery.id);
  }
  if (pendingQueue.length > 0) pumpQueue();
}
let pendingQueue: number[] = [];
const runningJobs = new Set<number>();
let nextSlotAt = 0;

function emitProgress(progress: DownloadProgress): void {
  emit('downloadProgress', { ...progress });
  schedulePersistQueue();
}

async function applyThrottle(bytesTransferred: number): Promise<void> {
  const kbps = settingsState?.downloadQueue.throttleKbps ?? 0;
  if (kbps <= 0 || bytesTransferred <= 0) return;
  const costMs = (bytesTransferred / (kbps * 1024)) * 1000;
  const now = Date.now();
  const waitUntil = Math.max(now, nextSlotAt) + costMs;
  nextSlotAt = waitUntil;
  const delay = waitUntil - now;
  if (delay > 15) await new Promise((r) => setTimeout(r, Math.min(delay, 10_000)));
}

async function fetchPageBytes(urls: string[]): Promise<Uint8Array> {
  const buf = await fetchImageBytes(urls);
  await applyThrottle(buf.length);
  return buf;
}

function pumpQueue(): void {
  const configured = settingsState?.downloadQueue.maxConcurrency ?? 2;
  const maxConcurrent = Math.max(1, Math.min(4, configured));
  while (runningJobs.size < maxConcurrent && pendingQueue.length > 0) {
    const nextId = pendingQueue.shift();
    if (nextId === undefined) break;
    const job = jobs.get(nextId);
    if (!job || job.cancelled) continue;
    runningJobs.add(nextId);
    void executeJob(job).finally(() => {
      runningJobs.delete(nextId);
      pumpQueue();
    });
  }
}

async function executeJob(job: DownloadJob): Promise<void> {
  const { gallery, format, progress } = job;
  const settings = settingsState ?? defaultSettings(await getDirs());
  const dirs = await getDirs();
  const baseDir = settings.downloadDir || dirs.downloadsDir;
  await allowDir(baseDir);
  await mkdir(baseDir, { recursive: true }).catch(() => undefined);

  const safeTitle = sanitizeFileName(progress.title) || `gallery-${gallery.id}`;
  const folderName = `[${gallery.id}] ${safeTitle}`;
  const targetFolder = await pathJoin(baseDir, folderName);

  progress.status = 'downloading';
  progress.completedPages = 0;
  progress.error = undefined;
  progress.nextRetryAt = undefined;
  emitProgress(progress);

  const startedAt = Date.now();
  let totalSize = 0;

  try {
    if (format === 'folder') await mkdir(targetFolder, { recursive: true });

    const coversDir = await pathJoin(dirs.dataDir, 'Covers');
    await mkdir(coversDir, { recursive: true }).catch(() => undefined);
    const coverExt = getExtFromPath(gallery.thumbnail.path);
    const coverFile = await pathJoin(coversDir, `${gallery.id}.${coverExt}`);
    try {
      const coverBuf = await fetchPageBytes(getThumbMirrorUrls(gallery.thumbnail.path, gallery.id));
      await writeFile(coverFile, coverBuf);
    } catch {
      // Cover art is best-effort.
    }

    let outputPath = targetFolder;

    // Manual fast path: parallel per-page fetch (mirror fallthrough,
    // shared throttle). Folder writes files directly; CBZ packs
    // locally via the streaming packer.
    const manualDownload = async (): Promise<void> => {
      const pages = [...gallery.pages];
      const results = new Array<CbzEntry | undefined>(pages.length);
      let cursor = 0;
      const fetchPage = async (): Promise<void> => {
        while (cursor < pages.length) {
          if (job.cancelled) return;
          const idx = cursor++;
          const page = pages[idx];
          const fileName = pageFileName(page.number, getExtFromPath(page.path));
          const buf = await fetchPageBytes(getImageMirrorUrls(page.path, gallery.id));
          if (job.cancelled) return;
          if (format === 'folder') {
            await writeFile(await pathJoin(targetFolder, fileName), buf);
          } else {
            results[idx] = { name: fileName, data: buf };
          }
          totalSize += buf.length;
          progress.completedPages++;
          const elapsedSec = Math.max(0.2, (Date.now() - startedAt) / 1000);
          progress.speedBps = Math.round(totalSize / elapsedSec);
          emitProgress(progress);
        }
      };
      await Promise.all(Array.from({ length: Math.min(PAGE_CONCURRENCY, pages.length) }, () => fetchPage()));
      if (job.cancelled) return;
      if (format === 'cbz') {
        progress.status = 'packing';
        progress.speedBps = 0;
        emitProgress(progress);
        await yieldTurn();
        outputPath = await pathJoin(baseDir, `${folderName}.cbz`);
        const entries = results.filter((r): r is CbzEntry => Boolean(r));
        totalSize = await packCbzToFile(outputPath, entries);
      }
    };

    try {
      await manualDownload();
    } catch (manualErr) {
      if (job.cancelled) return;
      // Bulk fallback: nhentai's official single-request archive.
      // Reached when manual fetching fails (rate limits, exhausted
      // mirrors); the normal retry policy applies if this also fails.
      progress.completedPages = 0;
      progress.error = undefined;
      progress.status = 'downloading';
      emitProgress(progress);
      totalSize = 0;
      try {
        if (format === 'cbz') {
          outputPath = await pathJoin(baseDir, `${folderName}.cbz`);
          const url = await issueBulkDownloadUrl(gallery.id, 'cbz');
          totalSize = await streamBulkToFile(job, url, outputPath, gallery.pages.length, startedAt);
        } else {
          const zipPath = await pathJoin(baseDir, `.${folderName}.zip.part`);
          try {
            const url = await issueBulkDownloadUrl(gallery.id, 'zip');
            await streamBulkToFile(job, url, zipPath, gallery.pages.length, startedAt);
            if (job.cancelled) return;
            const archive = await readFile(zipPath);
            const entries = parseZipIndex(archive);
            if (entries.length === 0) throw new Error('bulk ZIP contained no image pages.');
            let extracted = 0;
            for (const entry of entries) {
              if (job.cancelled) return;
              const data = await zipEntryData(archive, entry);
              if (!data) continue;
              const baseName = entry.name.split('/').pop()?.trim() || `${extracted + 1}.img`;
              const safeName = sanitizeFileName(baseName) || `${extracted + 1}.img`;
              await writeFile(await pathJoin(targetFolder, safeName), data);
              extracted += 1;
              totalSize += data.length;
              progress.completedPages = extracted;
              progress.speedBps = Math.round(totalSize / Math.max(0.2, (Date.now() - startedAt) / 1000));
              emitProgress(progress);
              await yieldTurn();
            }
            if (extracted === 0) throw new Error('bulk ZIP contained no readable image pages.');
          } finally {
            await remove(zipPath).catch(() => undefined);
          }
        }
      } catch {
        throw manualErr;
      }
    }
    if (job.cancelled) return;

    if (format === 'folder') {
      await writeFile(
        await pathJoin(targetFolder, 'metadata.json'),
        new TextEncoder().encode(
          JSON.stringify(
            {
              id: gallery.id,
              title: gallery.title,
              num_pages: gallery.num_pages,
              tags: gallery.tags,
              downloadedAt: new Date().toISOString(),
            },
            null,
            2
          )
        )
      );
    }

    upsertDownload({
      galleryId: gallery.id,
      title: progress.title,
      numPages: gallery.pages.length,
      format,
      outputPath,
      coverPath: coverFile,
      downloadedAt: Date.now(),
      sizeBytes: totalSize,
    });

    progress.status = 'completed';
    progress.speedBps = 0;
    progress.outputPath = outputPath;
    emitProgress(progress);
  } catch (err) {
    if (job.cancelled) return;
    handleFailure(job, err instanceof Error ? err.message : String(err));
  }
}

function handleFailure(job: DownloadJob, errorMessage: string): void {
  const { gallery, progress } = job;
  const queueConfig = settingsState?.downloadQueue;
  const maxRetries = queueConfig?.maxRetries ?? 3;
  const baseDelaySec = Math.max(2, queueConfig?.retryBaseDelaySec ?? 5);
  const nextAttempt = (progress.retryCount ?? 0) + 1;
  if (nextAttempt > maxRetries) {
    progress.status = 'error';
    progress.speedBps = 0;
    progress.error = errorMessage;
    progress.nextRetryAt = undefined;
    emitProgress(progress);
    return;
  }
  const delayMs = baseDelaySec * Math.pow(2, nextAttempt - 1) * 1000;
  progress.retryCount = nextAttempt;
  progress.maxRetries = maxRetries;
  progress.status = 'retrying';
  progress.speedBps = 0;
  progress.error = errorMessage;
  progress.nextRetryAt = Date.now() + delayMs;
  emitProgress(progress);
  job.retryTimer = setTimeout(() => {
    job.retryTimer = undefined;
    if (job.cancelled) return;
    progress.status = 'queued';
    progress.nextRetryAt = undefined;
    emitProgress(progress);
    if (!pendingQueue.includes(gallery.id)) pendingQueue.push(gallery.id);
    pumpQueue();
  }, delayMs);
}

const offlineUrls = new Map<number, string[]>();
const coverBlobUrls = new Map<string, string>();
function revokeOfflineUrls(galleryId: number): void {
  const urls = offlineUrls.get(galleryId);
  if (urls) urls.forEach((u) => URL.revokeObjectURL(u));
  offlineUrls.delete(galleryId);
}

async function listOfflinePages(galleryId: number): Promise<string[]> {
  await ensureInit();
  const record = libraryState?.downloads.find((d) => d.galleryId === galleryId);
  if (!record || !(await exists(record.outputPath).catch(() => false))) return [];
  revokeOfflineUrls(galleryId);
  let urls: string[];
  if (record.format === 'cbz') {
    const archive = await readFile(record.outputPath);
    urls = await cbzPageBlobs(archive);
  } else {
    const entries = await readDir(record.outputPath).catch(() => []);
    const files = entries
      .filter((e) => e.isFile && IMAGE_EXT_RE.test(e.name))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
    urls = [];
    for (const f of files) {
      const data = await readFile(await pathJoin(record.outputPath, f));
      urls.push(blobUrlFor(data, mimeFromName(f)));
      await yieldTurn();
    }
  }
  offlineUrls.set(galleryId, urls);
  return urls;
}

async function openOfflineGallery(galleryId: number): Promise<NhGalleryDetail | null> {
  await ensureInit();
  const record = libraryState?.downloads.find((d) => d.galleryId === galleryId);
  if (!record || !(await exists(record.outputPath).catch(() => false))) return null;
  const pageUrls = await listOfflinePages(galleryId);
  if (pageUrls.length === 0) return null;
  let coverUrl = pageUrls[0];
  if (record.coverPath && (await exists(record.coverPath).catch(() => false))) {
    const data = await readFile(record.coverPath);
    coverUrl = blobUrlFor(data, mimeFromName(record.coverPath));
  }
  return {
    id: record.galleryId,
    media_id: String(record.galleryId),
    title: { english: record.title, japanese: null, pretty: record.title },
    cover: { path: coverUrl, width: 350, height: 500 },
    thumbnail: { path: coverUrl, width: 250, height: 350 },
    scanlator: record.format === 'cbz' ? 'Offline CBZ' : 'Offline Folder',
    upload_date: Math.floor(record.downloadedAt / 1000),
    tags: [],
    num_pages: pageUrls.length,
    num_favorites: 0,
    pages: pageUrls.map((url, i) => ({
      number: i + 1,
      path: url,
      width: 1200,
      height: 1700,
      thumbnail: url,
      thumbnail_width: 250,
      thumbnail_height: 350,
      imageUrl: url,
      thumbUrl: url,
    })),
    coverUrl,
    thumbnailUrl: coverUrl,
  };
}

// ── Library mutations ─────────────────────────────────────────────────────

function upsertDownload(record: DownloadedGallery): void {
  if (!libraryState) return;
  const others = libraryState.downloads.filter((d) => d.galleryId !== record.galleryId);
  others.unshift(record);
  libraryState = { ...libraryState, downloads: others };
  void persistLibrary();
  emitLibrary();
}

function mergeImportedCollections(incoming: unknown): number {
  if (!libraryState || !Array.isArray(incoming)) return 0;
  let createdCount = 0;
  const collections = [...libraryState.collections];
  for (const raw of incoming) {
    if (!isRecord(raw)) continue;
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!name) continue;
    const galleryIds = Array.isArray(raw.galleryIds)
      ? [...new Set(raw.galleryIds.filter((n): n is number => typeof n === 'number' && n > 0))]
      : [];
    const items = Array.isArray(raw.items)
      ? raw.items
          .filter((x): x is Record<string, unknown> => isRecord(x) && typeof x.galleryId === 'number' && x.galleryId > 0)
          .map((x) => ({
            galleryId: x.galleryId as number,
            title: typeof x.title === 'string' ? x.title : `#${x.galleryId as number}`,
            thumbnailUrl: typeof x.thumbnailUrl === 'string' ? x.thumbnailUrl : '',
            numPages: typeof x.numPages === 'number' ? x.numPages : 0,
            addedAt: typeof x.addedAt === 'number' ? x.addedAt : Date.now(),
          }))
      : [];
    const existingIdx = collections.findIndex((c) => c.name.toLowerCase() === name.toLowerCase());
    if (existingIdx >= 0) {
      const existing = collections[existingIdx];
      const mergedIds = [...new Set([...existing.galleryIds, ...galleryIds])];
      const itemMap = new Map((existing.items ?? []).map((x) => [x.galleryId, x]));
      for (const it of items) if (!itemMap.has(it.galleryId)) itemMap.set(it.galleryId, it);
      collections[existingIdx] = {
        ...existing,
        galleryIds: mergedIds,
        items: mergedIds.map((id) => itemMap.get(id)).filter(Boolean) as typeof existing.items,
      };
    } else {
      collections.push({
        id: crypto.randomUUID(),
        name,
        galleryIds,
        items,
        createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now(),
      });
      createdCount++;
    }
  }
  libraryState = { ...libraryState, collections };
  void persistLibrary();
  emitLibrary();
  return createdCount;
}

// ── Init ──────────────────────────────────────────────────────────────────

async function loadVault(): Promise<void> {
  const raw = await secureGet(AUTH_KEY);
  if (!raw) {
    vault = { method: 'none' };
    return;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<VaultPayload>;
    vault =
      parsed.method === 'apikey' && parsed.apiKey ? { method: 'apikey', apiKey: parsed.apiKey } : { method: 'none' };
  } catch {
    vault = { method: 'none' };
  }
  // Stay-signed-in off: a persisted credential must not resurrect.
  if (vault.method === 'apikey' && settingsState && settingsState.rememberLogin === false) {
    vault = { method: 'none' };
    await secureDelete(AUTH_KEY);
  }
}

async function ensureInit(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      const dirs = await getDirs();
      const [settingsRaw, libraryRaw] = await Promise.all([cacheGet(SETTINGS_KEY), cacheGet(LIBRARY_KEY)]);
      settingsState = normaliseSettings(settingsRaw ? safeParse(settingsRaw) : null, dirs);
      libraryState = normaliseLibrary(libraryRaw ? safeParse(libraryRaw) : null);
      // Independent init work in parallel (startup must not serialize
      // mkdirs + vault + shortcut registration ahead of first data).
      await Promise.all([
        mkdir(dirs.dataDir, { recursive: true }).catch(() => undefined),
        (async () => {
          await mkdir(settingsState!.downloadDir, { recursive: true }).catch(() => undefined);
          await allowDir(settingsState!.downloadDir);
        })(),
        loadVault(),
        applyBossKey(),
      ]);
      await restoreQueue();
      if (vault.method === 'apikey') {
        void (async () => {
          const profile = await apiGetCurrentUser();
          if (profile) {
            authUser = profile;
            emitAuth();
            await apiGetAccountBlacklistIds();
          }
        })().catch(() => undefined);
      }
    })();
  }
  return initPromise;
}

function safeParse(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

// ── Settings mutations ────────────────────────────────────────────────────

async function updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  await ensureInit();
  const current = settingsState!;
  const prevRemember = current.rememberLogin ?? false;
  settingsState = {
    ...current,
    ...patch,
    downloadQueue: patch.downloadQueue ? { ...current.downloadQueue, ...patch.downloadQueue } : current.downloadQueue,
    reader: patch.reader ? { ...current.reader, ...patch.reader } : current.reader,
    filters: patch.filters ? { ...current.filters, ...patch.filters } : current.filters,
  };
  await persistSettings();
  emitSettings();
  await applyBossKey();
  if (settingsState.downloadDir) {
    await allowDir(settingsState.downloadDir);
    await mkdir(settingsState.downloadDir, { recursive: true }).catch(() => undefined);
  }
  // Remember-login toggle side effects (backup semantics): toggling on
  // persists the current credential; toggling off clears the persisted
  // copy (the live session stays signed in until quit/logout).
  const nextRemember = settingsState.rememberLogin ?? false;
  if (nextRemember !== prevRemember) {
    if (nextRemember && vault.method === 'apikey') {
      await securePut(AUTH_KEY, JSON.stringify(vault));
    } else if (!nextRemember) {
      await secureDelete(AUTH_KEY);
    }
  }
  return settingsState;
}

function commitSettings(next: AppSettings): AppSettings {
  settingsState = next;
  void persistSettings();
  emitSettings();
  return next;
}

// ── Bridge ────────────────────────────────────────────────────────────────

// The update found by the most recent check, held for installUpdate
// so the banner's Install button acts on exactly what was checked.
let pendingAppUpdate: Update | null = null;

const bridge: DesktopBridge = {
  app: {
    getInfo: async (): Promise<AppInfo> => {
      let version = '0.0.0';
      try {
        version = await getVersion();
      } catch {
        // dev/browser fallback
      }
      const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
      const chrome = /Chrome\/([\d.]+)/.exec(ua)?.[1] ?? '';
      return {
        name: 'NH Reader',
        version,
        electron: 'tauri',
        chrome,
        node: '',
        platform: platformId(),
        windowControls: 'native',
        isPackaged: false,
      };
    },
    openExternal: async (url: string) => {
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
        await openUrl(parsed.href);
        return true;
      } catch {
        return false;
      }
    },
    quit: async () => {
      await getCurrentWindow().close();
    },
    checkForUpdate: async () => {
      try {
        const update = await checkUpdater();
        if (!update) return null;
        pendingAppUpdate = update;
        return { version: update.version, notes: update.body ?? '', date: update.date ?? '' };
      } catch {
        return null;
      }
    },
    installUpdate: async (onProgress?: (percent: number) => void) => {
      try {
        if (!pendingAppUpdate) {
          pendingAppUpdate = await checkUpdater();
          if (!pendingAppUpdate) return false;
        }
        // deb/rpm installs have no signed updater artifact (the
        // bundler only signs AppImage/NSIS/DMG payloads): send the
        // user to the release page to install the new package there.
        const layout = await invoke<string>('install_layout').catch(() => 'portable');
        if (layout === 'package') {
          await openUrl(
            `https://github.com/HELIX-Origin-Dev/NH-Reader/releases/tag/v${pendingAppUpdate.version}`,
          ).catch(() => undefined);
          return false;
        }
        let downloaded = 0;
        let total = 0;
        await pendingAppUpdate.downloadAndInstall((event) => {
          if (event.event === 'Started') {
            total = event.data.contentLength ?? 0;
          } else if (event.event === 'Progress') {
            downloaded += event.data.chunkLength;
            onProgress?.(total > 0 ? Math.round((downloaded / total) * 100) : 0);
          }
        });
        await invoke('relaunch_app').catch(() => undefined);
        return true;
      } catch {
        return false;
      }
    },
    notifyUpdate: async (version: string) => {
      try {
        let granted = await isPermissionGranted();
        if (!granted) granted = (await requestPermission()) === 'granted';
        if (!granted) return;
        sendNotification({
          title: 'NH Reader update available',
          body: `Version ${version} is ready to install.`,
        });
      } catch {
        // Notifications are best-effort; the in-app banner still shows.
      }
    },
  },

  window: {
    minimize: async () => {
      await getCurrentWindow().minimize();
    },
    maximize: async () => {
      const win = getCurrentWindow();
      if (await win.isMaximized()) await win.unmaximize();
      else await win.maximize();
    },
    close: async () => {
      await getCurrentWindow().close();
    },
  },

  api: {
    getCdn: async () => getCdnConfig(),
    getPopular: () => apiGetPopular(),
    getLatest: (page) => apiGetLatest(page),
    search: (query, sort, page) => apiSearch(query, sort, page),
    getTagged: (tagId, sort, page) => apiGetTagged(tagId, sort, page),
    getFeedPage: (req) => apiGetFeedPage(req),
    getGallery: (id) => apiGetGallery(id),
    getRelated: (id) => apiGetRelated(id),
    getRandom: () => apiGetRandom(),
    autocompleteTags: (query, type, limit) => apiAutocompleteTags(query, type, limit),
    getTagsByType: (tagType, sort, page) => apiGetTagsByType(tagType, sort, page),
    getTagsByIds: (ids) => apiGetTagsByIds(ids),
    getCacheStats: async () => {
      await loadCacheIndex();
      let bytes = 0;
      for (const v of cacheBytes.values()) bytes += v;
      return { entries: cacheBytes.size, bytes };
    },
    refreshCache: async () => {
      await loadCacheIndex();
      for (const key of cacheBytes.keys()) {
        forceKeys.add(key);
        memCache.delete(key);
      }
      lastRevalidateAt.clear();
    },
  },

  auth: {
    getState: async () => {
      await ensureInit();
      return getAuthState();
    },
    loginWithApiKey: async (apiKey: string) => {
      await ensureInit();
      const clean = apiKey.trim().replace(/^Key\s+/i, '');
      if (!clean) throw new Error('API key cannot be empty.');
      const previous = { ...vault };
      const previousUser = authUser;
      vault = { method: 'apikey', apiKey: clean };
      const profile = await Promise.race([
        apiGetCurrentUser(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 30_000)),
      ]);
      if (!profile) {
        vault = previous;
        authUser = previousUser;
        throw new Error('Could not verify API key against nhentai.net/api/v2/user.');
      }
      authUser = profile;
      if (settingsState?.rememberLogin) {
        await securePut(AUTH_KEY, JSON.stringify(vault));
      } else {
        await secureDelete(AUTH_KEY);
      }
      emitAuth();
      void apiGetAccountBlacklistIds().catch(() => undefined);
      return getAuthState();
    },
    openApiKeysPage: async () => {
      await openUrl(NH_API_KEYS_URL);
    },
    logout: async () => {
      await ensureInit();
      vault = { method: 'none' };
      authUser = null;
      accountBlacklistIds = [];
      await secureDelete(AUTH_KEY);
      emitAuth();
      return getAuthState();
    },
    getFavorites: (page, query) => apiGetFavorites(page, query),
    toggleFavorite: (galleryId, favorite) => apiToggleFavorite(galleryId, favorite),
    syncBlacklist: () => apiGetAccountBlacklistTags(),
    updateAccountBlacklist: (added, removed) => apiUpdateAccountBlacklist(added, removed),
  },

  settings: {
    get: async () => {
      await ensureInit();
      return settingsState!;
    },
    update: (patch) => updateSettings(patch),
    pickDownloadDir: async () => {
      const picked = await dialogOpen({ directory: true, multiple: false });
      return typeof picked === 'string' ? picked : null;
    },
    saveFilterProfile: async (name, profileId) => {
      await ensureInit();
      const trimmed = name.trim();
      if (!trimmed) return settingsState!;
      const snapshot = JSON.parse(JSON.stringify(settingsState!.filters)) as FilterSettings;
      const profiles = [...settingsState!.filterProfiles];
      if (profileId) {
        const idx = profiles.findIndex((p) => p.id === profileId);
        if (idx >= 0) {
          profiles[idx] = { ...profiles[idx], name: trimmed, filters: snapshot, updatedAt: Date.now() };
          return commitSettings({ ...settingsState!, filterProfiles: profiles, activeFilterProfileId: profileId });
        }
      }
      const created = { id: crypto.randomUUID(), name: trimmed, filters: snapshot, updatedAt: Date.now() };
      return commitSettings({
        ...settingsState!,
        filterProfiles: [...profiles, created],
        activeFilterProfileId: created.id,
      });
    },
    applyFilterProfile: async (profileId) => {
      await ensureInit();
      const profile = settingsState!.filterProfiles.find((p) => p.id === profileId);
      if (!profile) return settingsState!;
      return commitSettings({
        ...settingsState!,
        filters: JSON.parse(JSON.stringify(profile.filters)) as FilterSettings,
        activeFilterProfileId: profile.id,
      });
    },
    renameFilterProfile: async (profileId, newName) => {
      await ensureInit();
      const trimmed = newName.trim();
      if (!trimmed) return settingsState!;
      return commitSettings({
        ...settingsState!,
        filterProfiles: settingsState!.filterProfiles.map((p) =>
          p.id === profileId ? { ...p, name: trimmed, updatedAt: Date.now() } : p
        ),
      });
    },
    deleteFilterProfile: async (profileId) => {
      await ensureInit();
      return commitSettings({
        ...settingsState!,
        filterProfiles: settingsState!.filterProfiles.filter((p) => p.id !== profileId),
        activeFilterProfileId: settingsState!.activeFilterProfileId === profileId ? null : settingsState!.activeFilterProfileId,
      });
    },
    setPin: async (pin: string) => {
      await ensureInit();
      const clean = pin.trim();
      if (clean.length < PIN_MIN_LENGTH) return false;
      const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
      const derived = bytesToHex(await derivePin(clean, salt));
      await securePut(PIN_KEY, JSON.stringify({ salt, derived }));
      settingsState = { ...settingsState!, pinEnabled: true };
      await persistSettings();
      emitSettings();
      return true;
    },
    verifyPin: async (pin: string) => {
      await ensureInit();
      if (!settingsState!.pinEnabled) return true;
      const raw = await secureGet(PIN_KEY);
      if (!raw) return true;
      try {
        const { salt, derived } = JSON.parse(raw) as { salt: string; derived: string };
        const attempt = await derivePin(pin.trim(), salt);
        const expected = hexToBytes(derived);
        if (attempt.length !== expected.length) return false;
        let diff = 0;
        for (let i = 0; i < attempt.length; i++) diff |= attempt[i] ^ expected[i];
        return diff === 0;
      } catch {
        return false;
      }
    },
    clearPin: async () => {
      await ensureInit();
      await secureDelete(PIN_KEY);
      settingsState = { ...settingsState!, pinEnabled: false };
      await persistSettings();
      emitSettings();
      return true;
    },
  },

  library: {
    get: async () => {
      await ensureInit();
      return libraryState!;
    },
    toggleLocalFavorite: async (item) => {
      await ensureInit();
      const lib = libraryState!;
      const pending = new Set(lib.pendingFavouriteRemovals ?? []);
      const idx = lib.localFavorites.findIndex((f) => f.galleryId === item.galleryId);
      let localFavorites: LibraryState['localFavorites'];
      if (idx >= 0) {
        localFavorites = lib.localFavorites.filter((f) => f.galleryId !== item.galleryId);
        pending.add(item.galleryId);
      } else {
        localFavorites = [{ ...item, addedAt: Date.now() }, ...lib.localFavorites];
        pending.delete(item.galleryId);
      }
      libraryState = { ...lib, localFavorites, pendingFavouriteRemovals: [...pending] };
      await persistLibrary();
      emitLibrary();
      return libraryState;
    },
    recordFavouriteRemoval: async (galleryId) => {
      await ensureInit();
      const lib = libraryState!;
      const pending = new Set(lib.pendingFavouriteRemovals ?? []);
      pending.add(galleryId);
      libraryState = {
        ...lib,
        localFavorites: lib.localFavorites.filter((f) => f.galleryId !== galleryId),
        pendingFavouriteRemovals: [...pending],
      };
      await persistLibrary();
      emitLibrary();
      return libraryState;
    },
    clearPendingFavouriteRemovals: async (ids) => {
      await ensureInit();
      if (!ids.length) return libraryState!;
      const cleared = new Set(ids);
      libraryState = {
        ...libraryState!,
        pendingFavouriteRemovals: (libraryState!.pendingFavouriteRemovals ?? []).filter((id) => !cleared.has(id)),
      };
      await persistLibrary();
      emitLibrary();
      return libraryState;
    },
    recordHistory: async (item) => {
      await ensureInit();
      const lib = libraryState!;
      const rest = lib.history.filter((h) => h.galleryId !== item.galleryId);
      rest.unshift({ ...item, lastReadAt: Date.now() });
      libraryState = { ...lib, history: rest.slice(0, HISTORY_LIMIT) };
      await persistLibrary();
      emitLibrary();
      return libraryState;
    },
    clearHistory: async () => {
      await ensureInit();
      libraryState = { ...libraryState!, history: [] };
      await persistLibrary();
      emitLibrary();
      return libraryState;
    },
    createCollection: async (name) => {
      await ensureInit();
      const trimmed = name.trim();
      if (!trimmed) return libraryState!;
      libraryState = {
        ...libraryState!,
        collections: [
          ...libraryState!.collections,
          { id: crypto.randomUUID(), name: trimmed, galleryIds: [], items: [], createdAt: Date.now() },
        ],
      };
      await persistLibrary();
      emitLibrary();
      return libraryState;
    },
    renameCollection: async (id, name) => {
      await ensureInit();
      const trimmed = name.trim();
      if (!trimmed) return libraryState!;
      libraryState = {
        ...libraryState!,
        collections: libraryState!.collections.map((c) => (c.id === id ? { ...c, name: trimmed } : c)),
      };
      await persistLibrary();
      emitLibrary();
      return libraryState;
    },
    deleteCollection: async (id) => {
      await ensureInit();
      libraryState = {
        ...libraryState!,
        collections: libraryState!.collections.filter((c) => c.id !== id),
      };
      await persistLibrary();
      emitLibrary();
      return libraryState;
    },
    toggleCollectionItem: async (collectionId, item) => {
      await ensureInit();
      const lib = libraryState!;
      const col = lib.collections.find((c) => c.id === collectionId);
      if (!col) return lib;
      let galleryIds: number[];
      let items = [...(col.items ?? [])];
      if (col.galleryIds.includes(item.galleryId)) {
        galleryIds = col.galleryIds.filter((id) => id !== item.galleryId);
        items = items.filter((x) => x.galleryId !== item.galleryId);
      } else {
        galleryIds = [item.galleryId, ...col.galleryIds];
        items = [
          {
            galleryId: item.galleryId,
            title: item.title ?? `#${item.galleryId}`,
            thumbnailUrl: item.thumbnailUrl ?? '',
            numPages: item.numPages ?? 0,
            addedAt: Date.now(),
          },
          ...items.filter((x) => x.galleryId !== item.galleryId),
        ];
      }
      libraryState = {
        ...lib,
        collections: lib.collections.map((c) => (c.id === collectionId ? { ...c, galleryIds, items } : c)),
      };
      await persistLibrary();
      emitLibrary();
      return libraryState;
    },
    reorderCollection: async (collectionId, orderedGalleryIds) => {
      await ensureInit();
      const lib = libraryState!;
      const col = lib.collections.find((c) => c.id === collectionId);
      if (!col) return lib;
      const allowed = new Set(col.galleryIds);
      const cleaned = orderedGalleryIds.filter((id) => allowed.has(id));
      for (const id of col.galleryIds) if (!cleaned.includes(id)) cleaned.push(id);
      const byId = new Map((col.items ?? []).map((x) => [x.galleryId, x]));
      libraryState = {
        ...lib,
        collections: lib.collections.map((c) =>
          c.id === collectionId
            ? { ...c, galleryIds: cleaned, items: cleaned.map((id) => byId.get(id)).filter(Boolean) as typeof col.items }
            : c
        ),
      };
      await persistLibrary();
      emitLibrary();
      return libraryState;
    },
    exportCollections: async () => {
      await ensureInit();
      const picked = await dialogSave({
        title: 'Export collections',
        defaultPath: 'nh-reader-collections.json',
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (!picked) return { exported: false, count: 0 };
      const collections = libraryState!.collections;
      await writeFile(picked, new TextEncoder().encode(JSON.stringify(collections, null, 2)));
      return { exported: true, count: collections.length, path: picked };
    },
    importCollections: async () => {
      await ensureInit();
      const picked = await dialogOpen({
        title: 'Import collections',
        multiple: false,
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (!picked || Array.isArray(picked)) return { imported: false, count: 0 };
      let parsed: unknown;
      try {
        parsed = JSON.parse(new TextDecoder().decode(await readFile(picked)));
      } catch {
        return { imported: false, count: 0 };
      }
      const count = mergeImportedCollections(parsed);
      return { imported: count > 0, count, library: libraryState! };
    },
  },

  downloads: {
    start: async (gallery, format) => {
      await ensureInit();
      const existing = jobs.get(gallery.id);
      if (
        existing &&
        (existing.progress.status === 'queued' ||
          existing.progress.status === 'downloading' ||
          existing.progress.status === 'packing' ||
          existing.progress.status === 'retrying')
      ) {
        return;
      }
      const settings = settingsState!;
      const resolvedFormat: DownloadFormat = format || settings.downloadFormat || 'cbz';
      const title = gallery.title.pretty || gallery.title.english || `Gallery ${gallery.id}`;
      const job: DownloadJob = {
        gallery,
        format: resolvedFormat,
        cancelled: false,
        progress: {
          galleryId: gallery.id,
          title,
          totalPages: gallery.pages.length,
          completedPages: 0,
          status: 'queued',
          format: resolvedFormat,
          speedBps: 0,
          retryCount: 0,
          maxRetries: settings.downloadQueue?.maxRetries ?? 3,
        },
      };
      jobs.set(gallery.id, job);
      emitProgress(job.progress);
      if (!pendingQueue.includes(gallery.id)) pendingQueue.push(gallery.id);
      pumpQueue();
    },
    cancel: async (galleryId) => {
      await ensureInit();
      const job = jobs.get(galleryId);
      if (!job) return;
      job.cancelled = true;
      if (job.retryTimer) {
        clearTimeout(job.retryTimer);
        job.retryTimer = undefined;
      }
      pendingQueue = pendingQueue.filter((id) => id !== galleryId);
      job.progress.status = 'cancelled';
      job.progress.speedBps = 0;
      job.progress.nextRetryAt = undefined;
      emitProgress(job.progress);
      pumpQueue();
    },
    retry: async (galleryId) => {
      await ensureInit();
      const job = jobs.get(galleryId);
      if (!job) return;
      if (job.retryTimer) {
        clearTimeout(job.retryTimer);
        job.retryTimer = undefined;
      }
      if (runningJobs.has(galleryId)) return;
      job.cancelled = false;
      job.progress.status = 'queued';
      job.progress.error = undefined;
      job.progress.nextRetryAt = undefined;
      job.progress.completedPages = 0;
      emitProgress(job.progress);
      if (!pendingQueue.includes(galleryId)) pendingQueue.push(galleryId);
      pumpQueue();
    },
    clearFinished: async () => {
      await ensureInit();
      for (const [id, job] of [...jobs.entries()]) {
        const { status } = job.progress;
        if (status === 'completed' || status === 'cancelled' || status === 'error') {
          if (job.retryTimer) clearTimeout(job.retryTimer);
          jobs.delete(id);
        }
      }
      return [...jobs.values()].map((j) => ({ ...j.progress }));
    },
    remove: async (galleryId) => {
      await ensureInit();
      const job = jobs.get(galleryId);
      if (job) {
        job.cancelled = true;
        if (job.retryTimer) clearTimeout(job.retryTimer);
        pendingQueue = pendingQueue.filter((id) => id !== galleryId);
        jobs.delete(galleryId);
        persistQueueNow();
      }
      revokeOfflineUrls(galleryId);
      libraryState = {
        ...libraryState!,
        downloads: libraryState!.downloads.filter((d) => d.galleryId !== galleryId),
      };
      await persistLibrary();
      emitLibrary();
      return libraryState;
    },
    openFolder: async (galleryId) => {
      await ensureInit();
      const record = libraryState!.downloads.find((d) => d.galleryId === galleryId);
      if (!record) return;
      await openPath(record.outputPath).catch(() => undefined);
    },
    listOfflinePages: (galleryId) => listOfflinePages(galleryId),
    openOfflineGallery: (galleryId) => openOfflineGallery(galleryId),
    coverUrl: async (coverPath: string) => {
      if (!coverPath) return '';
      const cached = coverBlobUrls.get(coverPath);
      if (cached) return cached;
      try {
        const data = await readFile(coverPath);
        const url = blobUrlFor(data, mimeFromName(coverPath));
        coverBlobUrls.set(coverPath, url);
        return url;
      } catch {
        return '';
      }
    },
    getActive: async () => {
      await ensureInit();
      // Completed jobs drop out (their library record persists
      // completion); cancelled/error stay for retry/remove surfaces.
      return [...jobs.values()]
        .filter((j) => j.progress.status !== 'completed')
        .map((j) => ({ ...j.progress }));
    },
  },

  on: {
    downloadProgress: subscribe('downloadProgress'),
    authChanged: subscribe('authChanged'),
    bossKey: subscribe('bossKey'),
    syncNowRequested: subscribe('syncNowRequested'),
    settingsChanged: subscribe('settingsChanged'),
    libraryChanged: subscribe('libraryChanged'),
  },
};

// ── System accent colorization ────────────────────────────────────────────
// The OS accent (Rust `system_accent` command) replaces the fixed accent
// choices: shades are derived per resolved theme and written as inline
// CSS vars on <html>, overriding the platform palette blocks. Recomputed
// when data-theme flips (system light/dark) and re-read on window focus
// so changing the OS accent while the app runs is picked up.

type Rgb = { r: number; g: number; b: number };

function hexToRgb(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 0xff, g: (n >> 8) & 0xff, b: n & 0xff };
}
function rgbToHex({ r, g, b }: Rgb): string {
  const p = (v: number) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');
  return `#${p(r)}${p(g)}${p(b)}`;
}
function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t };
}
function luminance({ r, g, b }: Rgb): number {
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = luminance(a) >= luminance(b) ? [luminance(a), luminance(b)] : [luminance(b), luminance(a)];
  return (hi + 0.05) / (lo + 0.05);
}

let systemAccentHex: string | null = null;

// Synchronous cache of the last-read system accent (per theme — the
// OS accent shade itself varies light/dark): applied at install
// before the async Rust read resolves, so reloads/launches never flash
// a stale or stylesheet color first.
function accentCacheKey(light: boolean): string {
  return `nh.system-accent.${light ? 'light' : 'dark'}.v1`;
}
function cachedAccentHex(light: boolean): string | null {
  try {
    const v = window.localStorage.getItem(accentCacheKey(light));
    return v && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null;
  } catch {
    return null;
  }
}
function storeAccentHex(hex: string, light: boolean): void {
  try {
    window.localStorage.setItem(accentCacheKey(light), hex);
  } catch {
    // storage unavailable — live reads still apply
  }
}

interface AccentShades {
  accent: string;
  hover: string;
  deep: string;
  text: string;
  soft: string;
  onAccent: string;
}

function deriveAccentShades(base: Rgb, light: boolean): AccentShades {
  const white: Rgb = { r: 255, g: 255, b: 255 };
  const black: Rgb = { r: 0, g: 0, b: 0 };
  let accent: Rgb;
  let hover: Rgb;
  let deep: Rgb;
  let text: Rgb;
  let softAlpha: number;
  // The OS accent is used as-is in both themes (the system keys already
  // carry theme-appropriate values; re-read on every theme flip/focus —
  // see refreshSystemAccent). Only hover/deep derivatives and a
  // contrast-safe text shade are computed.
  if (light) {
    accent = base;
    hover = mixRgb(base, white, 0.1);
    deep = mixRgb(base, black, 0.14);
    text = base;
    // Accent-as-text must stay readable on the light window (#F3F3F3):
    // darken stepwise until it clears 3.5:1.
    const bg: Rgb = { r: 243, g: 243, b: 243 };
    let guard = 0;
    while (contrast(text, bg) < 3.5 && guard++ < 8) text = mixRgb(text, black, 0.12);
    softAlpha = 0.1;
  } else {
    accent = base;
    hover = mixRgb(base, white, 0.1);
    deep = mixRgb(base, black, 0.12);
    text = base;
    const bg: Rgb = { r: 32, g: 32, b: 32 };
    let guard = 0;
    while (contrast(text, bg) < 3.5 && guard++ < 8) text = mixRgb(text, white, 0.12);
    softAlpha = 0.16;
  }
  const onAccent = contrast(accent, white) >= contrast(accent, black) ? '#ffffff' : '#000000';
  return {
    accent: rgbToHex(accent),
    hover: rgbToHex(hover),
    deep: rgbToHex(deep),
    text: rgbToHex(text),
    soft: `rgba(${base.r}, ${base.g}, ${base.b}, ${softAlpha})`,
    onAccent,
  };
}

function applySystemAccent(): void {
  if (!systemAccentHex) return;
  const base = hexToRgb(systemAccentHex);
  if (!base) return;
  const light = document.documentElement.dataset.theme === 'light';
  const shades = deriveAccentShades(base, light);
  const root = document.documentElement.style;
  root.setProperty('--color-accent', shades.accent, 'important');
  root.setProperty('--color-accent-hover', shades.hover, 'important');
  root.setProperty('--color-accent-deep', shades.deep, 'important');
  root.setProperty('--color-accent-text', shades.text, 'important');
  root.setProperty('--color-accent-soft', shades.soft, 'important');
  root.setProperty('--color-on-accent', shades.onAccent, 'important');
}


interface SystemColorsReply {
  background: string;
  foreground: string;
}

// Whole-palette derivation from the system anchors (Windows
// UISettings Background/Foreground via Rust; other platforms use the
// CSS Canvas/CanvasText keywords, which resolve to the same anchors
// in their native webviews). Mix percentages mirror _tokens.scss.
function sysColorsCacheKey(light: boolean): string {
  return `nh.syscolors.${light ? 'light' : 'dark'}.v1`;
}

function applySystemPalette(bgHex: string, fgHex: string, light: boolean): void {
  const bg = hexToRgb(bgHex);
  const fg = hexToRgb(fgHex);
  if (!bg || !fg) return;
  const root = document.documentElement.style;
  const set = (name: string, value: string) => root.setProperty(name, value, 'important');
  const mix = (t: number) => rgbToHex(mixRgb(bg, fg, t));
  set('--color-bg', rgbToHex(bg));
  set('--color-bg-raised', mix(light ? 0.04 : 0.08));
  set('--color-surface', mix(light ? 0 : 0.12));
  set('--color-surface-hover', mix(light ? 0.05 : 0.16));
  set('--color-surface-active', mix(light ? 0.09 : 0.2));
  set('--color-text', rgbToHex(fg));
  set('--color-text-muted', mix(0.72));
  set('--color-text-subtle', mix(0.52));
  set('--color-text-disabled', mix(0.36));
  set('--color-border', `rgba(${fg.r}, ${fg.g}, ${fg.b}, 0.1)`);
  set('--color-border-strong', `rgba(${fg.r}, ${fg.g}, ${fg.b}, 0.22)`);
  set('--frame-from', mix(light ? 0.12 : 0.06));
  set('--frame-to', rgbToHex(bg));
}

function cachedSystemColors(light: boolean): SystemColorsReply | null {
  try {
    const raw = window.localStorage.getItem(sysColorsCacheKey(light));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SystemColorsReply;
    return parsed && /^#[0-9a-f]{6}$/i.test(parsed.background) && /^#[0-9a-f]{6}$/i.test(parsed.foreground)
      ? parsed
      : null;
  } catch {
    return null;
  }
}

async function refreshSystemAccent(): Promise<void> {
  const light = document.documentElement.dataset.theme === 'light';
  const hex = await invoke<string | null>('system_accent', { light }).catch(() => null);
  if (hex && /^#[0-9a-f]{6}$/i.test(hex)) {
    systemAccentHex = hex.toLowerCase();
    storeAccentHex(systemAccentHex, light);
    applySystemAccent();
  }
  const colors = await invoke<SystemColorsReply | null>('system_colors', { light }).catch(() => null);
  if (colors && /^#[0-9a-f]{6}$/i.test(colors.background) && /^#[0-9a-f]{6}$/i.test(colors.foreground)) {
    applySystemPalette(colors.background, colors.foreground, light);
    try {
      window.localStorage.setItem(sysColorsCacheKey(light), JSON.stringify(colors));
    } catch {
      // storage unavailable — live reads still apply
    }
  }
}

function initSystemAccent(): void {
  const light = document.documentElement.dataset.theme === 'light';
  systemAccentHex = cachedAccentHex(light);
  if (systemAccentHex) applySystemAccent();
  const cachedColors = cachedSystemColors(light);
  if (cachedColors) applySystemPalette(cachedColors.background, cachedColors.foreground, light);
  void refreshSystemAccent();
  // Theme flips change the OS accent values themselves (Windows DWM
  // keys, macOS dark variants), so re-read from the system on every
  // data-theme change rather than reusing the previous theme's read.
  let themeRefreshTimer: ReturnType<typeof setTimeout> | undefined;
  new MutationObserver(() => {
    if (themeRefreshTimer) clearTimeout(themeRefreshTimer);
    themeRefreshTimer = setTimeout(() => void refreshSystemAccent(), 60);
  }).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  void getCurrentWindow()
    .onFocusChanged(({ payload: focused }) => {
      if (focused) void refreshSystemAccent();
    })
    .catch(() => undefined);
}

export function installTauriBridge(): void {
  window.desktop = bridge;
  document.documentElement.dataset.platform = platformId();
  initSystemAccent();
  void ensureInit().catch(() => undefined);
}

/**
 * Domain model shared by the main and renderer processes.
 *
 * Isomorphic by contract: no `electron`, no `node:*`, no DOM. This file is
 * compiled into `dist-electron/shared` for the main process and bundled into
 * the renderer at the same time.
 *
 * Naming preserves the upstream API shape (`media_id`, `num_pages`, …) where
 * values come straight off the wire, so mapping code stays obvious. Domain
 * concepts introduced by this app use camelCase.
 */

// ── Catalog ───────────────────────────────────────────────────────────────

export type NhSortOrder = 'date' | 'popular' | 'popular-today' | 'popular-week' | 'popular-month';

export type NhTagType =
  | 'tag'
  | 'artist'
  | 'character'
  | 'parody'
  | 'group'
  | 'language'
  | 'category';

export interface NhTag {
  id: number;
  type: NhTagType | string;
  name: string;
  slug: string;
  url?: string;
  count?: number;
  description?: string;
}

/** A lightweight tag reference used by filters — no count or description. */
export interface NhTagRef {
  id: number;
  type: string;
  name: string;
  slug?: string;
}

export interface NhGallerySummary {
  id: number;
  media_id: string;
  english_title: string;
  japanese_title: string | null;
  thumbnail: string;
  thumbnail_width: number;
  thumbnail_height: number;
  num_pages: number;
  num_favorites: number;
  tag_ids: number[];
  blacklisted?: boolean;
  /** Resolved client-side cover URL. */
  thumbnailUrl?: string;
}

export interface NhGalleryPage {
  number: number;
  path: string;
  width: number;
  height: number;
  thumbnail: string;
  thumbnail_width: number;
  thumbnail_height: number;
  /** Resolved client-side full image URL. */
  imageUrl?: string;
  /** Resolved client-side thumbnail URL. */
  thumbUrl?: string;
}

export interface NhGalleryDetail {
  id: number;
  media_id: string;
  title: {
    english: string;
    japanese: string | null;
    pretty: string;
  };
  cover: {
    path: string;
    width: number;
    height: number;
  };
  thumbnail: {
    path: string;
    width: number;
    height: number;
  };
  scanlator: string;
  upload_date: number;
  tags: NhTag[];
  num_pages: number;
  num_favorites: number;
  pages: NhGalleryPage[];
  is_favorited?: boolean;
  coverUrl?: string;
  thumbnailUrl?: string;
}

export interface NhGalleryListResponse {
  result: NhGallerySummary[];
  num_pages: number;
  per_page: number;
  total_hidden?: number;
}

// ── CDN ───────────────────────────────────────────────────────────────────

export interface NhCdnConfig {
  image_servers: string[];
  thumb_servers: string[];
}

// ── Account ───────────────────────────────────────────────────────────────

export interface NhUserProfile {
  id: number;
  username: string;
  slug: string;
  avatar_url?: string;
  date_joined?: number;
  about?: string;
}

export interface AuthState {
  isAuthenticated: boolean;
  method: 'none' | 'apikey';
  user: NhUserProfile | null;
  accountBlacklistIds: number[];
}

// ── Filtering ─────────────────────────────────────────────────────────────

export type LanguageFilter = 'all' | 'english' | 'japanese' | 'chinese';

export interface FilterSettings {
  /** Hide blacklisted/excluded galleries outright instead of greying them out. */
  hardHideBlacklisted: boolean;
  syncWithAccountBlacklist: boolean;
  /**
   * Local filter "block" state (chip cycle) — hides matching galleries in
   * this app only. Deliberately separate from the account blacklist below:
   * blocking a tag as a filter never touches the nhentai account.
   */
  excludedTags: NhTagRef[];
  /**
   * The blacklist proper — nhentai's own account blacklist, mirrored
   * locally. Binary toggle in its own Settings section (1 click adds,
   * 2nd click removes = null); local-only until the global two-way sync
   * pushes it. Blacklisted tags cannot be selected as filters (they are
   * greyed out) until removed from this list.
   */
  blacklistTags: NhTagRef[];
  /**
   * Tags a gallery must carry — the tri-state tag chip's "filter" state.
   * Semantics are AND, like the site's search: every required tag must be
   * present. Chips cycle filter → block → neutral, driving this list and
   * `excludedTags` together.
   */
  requiredTags: NhTagRef[];
  /**
   * Account-blacklist tag ids the user has locally removed from the
   * blacklist (toggle off in the blacklist section) but not yet pushed.
   * The removal is local-only until the global two-way sync pushes it;
   * see filterEngine `toggleBlacklistTag` / `effectiveBlacklistIds`.
   */
  blacklistExemptions: number[];
  requiredLanguage: LanguageFilter;
  excludedLanguages: Array<'english' | 'japanese' | 'chinese'>;
  minPages: number;
  maxPages: number;
  mutedKeywords: string[];
}

/** A named, savable set of filter settings. */
export interface FilterProfile {
  id: string;
  name: string;
  filters: FilterSettings;
  updatedAt: number;
}

// ── Reader ────────────────────────────────────────────────────────────────

export type ReaderMode = 'single' | 'double' | 'webtoon';
export type ReadingDirection = 'rtl' | 'ltr';
export type ReaderFit = 'width' | 'height' | 'original';

export interface ReaderSettings {
  mode: ReaderMode;
  direction: ReadingDirection;
  fit: ReaderFit;
  preloadPages: number;
  showPageNumbers: boolean;
  // Reader background is fixed (no theme picker — the old
  // obsidian/slate/black options were near-identical imagined schemes).
}

// ── Localisation ──────────────────────────────────────────────────────────

export type SupportedLocale =
  | 'en'
  | 'ja'
  | 'zh-CN'
  | 'zh-TW'
  | 'uk'
  | 'ar'
  | 'he'
  | 'tr'
  | 'cs'
  | 'el'
  | 'ro'
  | 'km';

export const SUPPORTED_LOCALES: readonly SupportedLocale[] = [
  'en',
  'ja',
  'zh-CN',
  'zh-TW',
  'uk',
  'ar',
  'he',
  'tr',
  'cs',
  'el',
  'ro',
  'km',
];

/** Locales that read right-to-left. */
export const RTL_LOCALES: readonly SupportedLocale[] = ['ar', 'he'];

export function isSupportedLocale(value: unknown): value is SupportedLocale {
  return typeof value === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

export function isRtlLocale(locale: SupportedLocale): boolean {
  return (RTL_LOCALES as readonly string[]).includes(locale);
}

// ── Downloads ─────────────────────────────────────────────────────────────

export type DownloadFormat = 'folder' | 'cbz';

export interface DownloadQueueSettings {
  maxConcurrency: number;
  /** 0 = unlimited; otherwise max download speed in KB/s. */
  throttleKbps: number;
  maxRetries: number;
  retryBaseDelaySec: number;
}

export type DownloadStatus =
  | 'queued'
  | 'downloading'
  | 'retrying'
  | 'packing'
  | 'completed'
  | 'error'
  | 'cancelled';

export interface DownloadProgress {
  galleryId: number;
  title: string;
  totalPages: number;
  completedPages: number;
  status: DownloadStatus;
  format: DownloadFormat;
  speedBps?: number;
  retryCount?: number;
  maxRetries?: number;
  nextRetryAt?: number;
  outputPath?: string;
  error?: string;
}

export interface DownloadedGallery {
  galleryId: number;
  title: string;
  numPages: number;
  format: DownloadFormat;
  outputPath: string;
  coverPath: string;
  downloadedAt: number;
  sizeBytes: number;
}

// ── Library ───────────────────────────────────────────────────────────────

export interface ReadingHistoryItem {
  galleryId: number;
  title: string;
  thumbnailUrl: string;
  numPages: number;
  lastPage: number;
  lastReadAt: number;
}

export interface LocalFavoriteItem {
  galleryId: number;
  title: string;
  thumbnailUrl: string;
  numPages: number;
  addedAt: number;
}

export interface CollectionGalleryItem {
  galleryId: number;
  title: string;
  thumbnailUrl: string;
  numPages: number;
  addedAt: number;
}

export interface CustomCollection {
  id: string;
  name: string;
  galleryIds: number[];
  items?: CollectionGalleryItem[];
  createdAt: number;
}

export interface LibraryState {
  localFavorites: LocalFavoriteItem[];
  history: ReadingHistoryItem[];
  collections: CustomCollection[];
  downloads: DownloadedGallery[];
  /**
   * Sync journal: gallery ids whose local favourite was removed and
   * whose removal has not yet been pushed to the account. Without this,
   * two-way sync cannot distinguish "removed locally" from "exists on
   * account, not yet pulled" and would resurrect removals. Cleared by
   * sync after the removal is pushed (or found already absent).
   */
  pendingFavouriteRemovals?: number[];
}

// ── Settings ──────────────────────────────────────────────────────────────

export interface AppSettings {
  locale: SupportedLocale;
  /** Appearance: fixed dark, fixed light, or follow the OS (see styles/_tokens.scss). */
  colorScheme: 'dark' | 'light' | 'system';
  /**
   * Main-process log levels (electron-log file+console transports):
   * separate keys per mode, so a dev run never overrides the
   * production setting or vice versa. `null` = logging disabled;
   * defaults are dev `info` / production `null`. Both keys accept the
   * same explicit values, including hand-edited ones.
   */
  devLogLevel: 'error' | 'warn' | 'info' | 'debug' | null;
  prodLogLevel: 'error' | 'warn' | 'info' | 'debug' | null;
  bossKey: string;
  pinEnabled: boolean;
  /** Opt-in: allow OS desktop notifications (update alerts). Default off. */
  notificationsEnabled?: boolean;
  /**
   * The user's own date of birth, used ONLY to pass nhentai's age gate
   * in the hidden browser window with the real date (never a made-up
   * one). `null`/absent = not set: the engine leaves the gate untouched
   * instead of inventing a DOB.
   */
  ageGateDob?: { month: number; day: number; year: number } | null;
  /**
   * Stay signed in across sessions: when true the verified API key is
   * persisted (OS-encrypted vault) and restored on launch; when false
   * login lasts only for the current session. Default OFF (opt-in);
   * toggling on persists both this setting and the credential.
   */
  rememberLogin?: boolean;
  downloadFormat: DownloadFormat;
  downloadDir: string;
  downloadQueue: DownloadQueueSettings;
  reader: ReaderSettings;
  filters: FilterSettings;
  filterProfiles: FilterProfile[];
  activeFilterProfileId: string | null;
}

// ── Diagnostics ───────────────────────────────────────────────────────────

export interface CacheStats {
  entries: number;
  bytes: number;
}

export interface NhFeedPageRequest {
  kind: 'latest' | 'search' | 'tag';
  query?: string;
  tagId?: number;
  /** Tag-page slug for deep links whose tag is not in the local registry yet. */
  slug?: string;
  sort?: NhSortOrder;
  /** 1-based UI page number. */
  page: number;
  /** Exact UI slot count (30 = 3 rows × 10 cols on desktop, 10 on mobile). */
  pageSize: number;
  filters: FilterSettings;
  /** True only on explicit user Refresh to drop the local pool for this scope. */
  forceRefresh?: boolean;
}

export interface NhFeedPageResponse {
  items: NhGallerySummary[];
  page: number;
  pageSize: number;
  totalPages: number;
  hasNext: boolean;
  hiddenCount: number;
  /** Number of upstream API pages fetched to satisfy this request (0 on local pool hit). */
  fetchedUpstreamPages: number;
}

/** Engine ad-guard stats (blocked ads/trackers in the hidden browser). */
export interface AdShieldStats {
  enabled: boolean;
  blockedCount: number;
  recentBlockedDomains: string[];
}

/** Anything the renderer can safely learn about the running build. */
export interface AppInfo {
  name: string;
  version: string;
  electron: string;
  chrome: string;
  node: string;
  /** `process.platform` as a plain string so this file stays isomorphic. */
  platform: string;
  /**
   * Who draws the window controls on this OS, decided by the platform
   * adapter (`'native'` = OS/WM-provided, `'custom'` = renderer-drawn).
   */
  windowControls: 'native' | 'custom';
  /** True in the packaged production build (drives the mode log default). */
  isPackaged: boolean;
}

/** One available app update reported by the Tauri updater check. */
export interface AppUpdateInfo {
  version: string;
  notes: string;
  date: string;
}

// ── Narrowing helpers ─────────────────────────────────────────────────────

export function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function asBoolean(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export function asArray<T>(value: unknown, guard: (item: unknown) => item is T): T[] {
  return Array.isArray(value) ? value.filter(guard) : [];
}

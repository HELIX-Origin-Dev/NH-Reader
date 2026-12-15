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

export interface NhComment {
  id: number;
  gallery_id: number;
  poster: {
    id: number;
    username: string;
    slug: string;
    avatar_url?: string;
  };
  post_date: number;
  body: string;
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
  cloudflareRequired: boolean;
}

// ── Filtering ─────────────────────────────────────────────────────────────

export type LanguageFilter = 'all' | 'english' | 'japanese' | 'chinese';

export interface FilterSettings {
  /** Hide blacklisted/excluded galleries outright instead of greying them out. */
  hardHideBlacklisted: boolean;
  syncWithAccountBlacklist: boolean;
  excludedTags: NhTagRef[];
  /**
   * Tags a gallery must carry — the tri-state tag chip's "filter" state.
   * Semantics are AND, like the site's search: every required tag must be
   * present. Chips cycle filter → block → neutral, driving this list and
   * `excludedTags` together.
   */
  requiredTags: NhTagRef[];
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
  backgroundColor: 'obsidian' | 'black' | 'slate';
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
}

// ── Settings ──────────────────────────────────────────────────────────────

export interface AppSettings {
  locale: SupportedLocale;
  sfwBlur: boolean;
  bossKey: string;
  pinEnabled: boolean;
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

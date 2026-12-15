/**
 * LocalStore — settings, library, filter profiles and privacy PIN.
 *
 * One owner for all persisted user state, split across two files:
 *   `settings.json`  preferences, filter profiles, PIN material
 *   `library.json`   favourites, history, collections, downloads
 *
 * Design notes:
 *
 *  - **In-memory first.** The constructor seeds defaults so the app can paint
 *    before any disk I/O. `init()` loads the real values asynchronously.
 *  - **Writes are serialized per file and atomic.** Each file has its own write
 *    queue, and every write goes to a temp file then renames, so concurrent
 *    updates cannot interleave and a crash cannot leave a truncated file.
 *  - **Field-by-field normalisation on load.** A hand-edited, corrupt or
 *    older-versioned file must never prevent startup; unknown or ill-typed
 *    values fall back per field rather than failing wholesale.
 *  - **PIN material is never exposed.** `getSettings()` strips `pinSalt` and
 *    `pinDerived`; they live only in the stored file and the private state.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { promisify } from 'node:util';

import { getAppDirectories, type AppDirectories } from './appDirectories';
import { DEFAULT_FILTER_SETTINGS } from '../../shared/filterEngine';
import { isSupportedLocale } from '../../shared/types';
import type {
  AppSettings,
  CollectionGalleryItem,
  DownloadedGallery,
  FilterProfile,
  LibraryState,
  LocalFavoriteItem,
  ReadingHistoryItem,
} from '../../shared/types';

const pbkdf2Async = promisify(crypto.pbkdf2);

/** PBKDF2 parameters for the privacy PIN. Kept together so they are auditable. */
export const PIN_ITERATIONS = 120_000;
export const PIN_KEY_LENGTH = 32;
export const PIN_DIGEST = 'sha256';
export const PIN_MIN_LENGTH = 4;

/** Reading history is capped so the file cannot grow without bound. */
export const HISTORY_LIMIT = 250;

// ── Stored shapes ─────────────────────────────────────────────────────────

/** Settings as persisted — includes PIN material that must never be exposed. */
interface StoredSettings extends AppSettings {
  pinSalt?: string;
  pinDerived?: string;
}

type SettingsListener = (settings: AppSettings) => void;
type LibraryListener = (library: LibraryState) => void;

export interface LocalStoreOptions {
  /** Point the whole store at a different root — used by tests. */
  rootDir?: string;
  directories?: AppDirectories;
}

// ── Defaults ──────────────────────────────────────────────────────────────

function defaultSettings(dirs: AppDirectories): StoredSettings {
  return {
    locale: 'en',
    adshieldEnabled: true,
    registerDeepLinks: false,
    colorScheme: 'dark',
    // Separate log-level keys per mode: dev defaults to info,
    // production to disabled (null). Neither mode's writes touch the
    // other's key.
    devLogLevel: 'info',
    prodLogLevel: null,
    sfwBlur: true,
    bossKey: 'CommandOrControl+Shift+H',
    pinEnabled: false,
    downloadFormat: 'cbz',
    downloadDir: dirs.downloadsDir,
    downloadQueue: {
      maxConcurrency: 2,
      throttleKbps: 0,
      maxRetries: 3,
      retryBaseDelaySec: 5,
    },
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

// ── Normalisation helpers ─────────────────────────────────────────────────

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const pickString = (v: unknown, fallback: string): string =>
  typeof v === 'string' ? v : fallback;

const pickNumber = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback;

const pickBoolean = (v: unknown, fallback: boolean): boolean =>
  typeof v === 'boolean' ? v : fallback;

const pickOneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;

/**
 * Coerce unknown persisted settings into a valid object, field by field.
 * Never throws.
 */
const LOG_LEVELS = ['error', 'warn', 'info', 'debug'] as const;

/** `null` is explicit (logging disabled); absent/invalid falls back per key. */
function pickLogLevel(v: unknown, fallback: AppSettings['devLogLevel']): AppSettings['devLogLevel'] {
  if (v === null) return null;
  return typeof v === 'string' && (LOG_LEVELS as readonly string[]).includes(v)
    ? (v as (typeof LOG_LEVELS)[number])
    : fallback;
}

export function normaliseSettings(raw: unknown, dirs: AppDirectories): StoredSettings {
  const s = isRecord(raw) ? raw : {};
  const defaults = defaultSettings(dirs);

  const q = isRecord(s.downloadQueue) ? s.downloadQueue : {};
  const r = isRecord(s.reader) ? s.reader : {};
  const f = isRecord(s.filters) ? s.filters : {};
  const devLogLevel = pickLogLevel(s.devLogLevel, defaults.devLogLevel);
  const prodLogLevel = pickLogLevel(s.prodLogLevel, defaults.prodLogLevel);

  return {
    locale: isSupportedLocale(s.locale) ? s.locale : defaults.locale,
    adshieldEnabled: pickBoolean(s.adshieldEnabled, defaults.adshieldEnabled),
    registerDeepLinks: pickBoolean(s.registerDeepLinks, defaults.registerDeepLinks),
    colorScheme: pickOneOf(s.colorScheme, ['dark', 'light', 'system'] as const, defaults.colorScheme),
    devLogLevel,
    prodLogLevel,
    sfwBlur: pickBoolean(s.sfwBlur, defaults.sfwBlur),
    bossKey: pickString(s.bossKey, defaults.bossKey),
    pinEnabled: pickBoolean(s.pinEnabled, defaults.pinEnabled),
    downloadFormat: pickOneOf(s.downloadFormat, ['folder', 'cbz'] as const, defaults.downloadFormat),
    downloadDir: pickString(s.downloadDir, defaults.downloadDir),

    downloadQueue: {
      maxConcurrency: pickNumber(q.maxConcurrency, defaults.downloadQueue.maxConcurrency),
      throttleKbps: pickNumber(q.throttleKbps, defaults.downloadQueue.throttleKbps),
      maxRetries: pickNumber(q.maxRetries, defaults.downloadQueue.maxRetries),
      retryBaseDelaySec: pickNumber(q.retryBaseDelaySec, defaults.downloadQueue.retryBaseDelaySec),
    },

    reader: {
      mode: pickOneOf(r.mode, ['single', 'double', 'webtoon'] as const, defaults.reader.mode),
      direction: pickOneOf(r.direction, ['rtl', 'ltr'] as const, defaults.reader.direction),
      fit: pickOneOf(r.fit, ['width', 'height', 'original'] as const, defaults.reader.fit),
      preloadPages: pickNumber(r.preloadPages, defaults.reader.preloadPages),
      showPageNumbers: pickBoolean(r.showPageNumbers, defaults.reader.showPageNumbers),
      backgroundColor: pickOneOf(
        r.backgroundColor,
        ['obsidian', 'black', 'slate'] as const,
        defaults.reader.backgroundColor
      ),
    },

    filters: {
      hardHideBlacklisted: pickBoolean(
        f.hardHideBlacklisted,
        DEFAULT_FILTER_SETTINGS.hardHideBlacklisted
      ),
      syncWithAccountBlacklist: pickBoolean(
        f.syncWithAccountBlacklist,
        DEFAULT_FILTER_SETTINGS.syncWithAccountBlacklist
      ),
      excludedTags: Array.isArray(f.excludedTags)
        ? f.excludedTags.filter(
            (t): t is FilterProfile['filters']['excludedTags'][number] =>
              isRecord(t) &&
              typeof t.id === 'number' &&
              typeof t.type === 'string' &&
              typeof t.name === 'string'
          )
        : DEFAULT_FILTER_SETTINGS.excludedTags,
      requiredTags: Array.isArray(f.requiredTags)
        ? f.requiredTags.filter(
            (t): t is FilterProfile['filters']['requiredTags'][number] =>
              isRecord(t) &&
              typeof t.id === 'number' &&
              typeof t.type === 'string' &&
              typeof t.name === 'string'
          )
        : DEFAULT_FILTER_SETTINGS.requiredTags,
      blacklistTags: Array.isArray(f.blacklistTags)
        ? f.blacklistTags.filter(
            (t): t is FilterProfile['filters']['blacklistTags'][number] =>
              isRecord(t) &&
              typeof t.id === 'number' &&
              typeof t.type === 'string' &&
              typeof t.name === 'string'
          )
        : DEFAULT_FILTER_SETTINGS.blacklistTags,
      blacklistExemptions: Array.isArray(f.blacklistExemptions)
        ? [...new Set(f.blacklistExemptions.filter((id): id is number => typeof id === 'number' && id > 0))]
        : DEFAULT_FILTER_SETTINGS.blacklistExemptions,
      requiredLanguage: pickOneOf(
        f.requiredLanguage,
        ['all', 'english', 'japanese', 'chinese'] as const,
        DEFAULT_FILTER_SETTINGS.requiredLanguage
      ),
      excludedLanguages: Array.isArray(f.excludedLanguages)
        ? f.excludedLanguages.filter(
            (l): l is 'english' | 'japanese' | 'chinese' =>
              l === 'english' || l === 'japanese' || l === 'chinese'
          )
        : DEFAULT_FILTER_SETTINGS.excludedLanguages,
      minPages: pickNumber(f.minPages, DEFAULT_FILTER_SETTINGS.minPages),
      maxPages: pickNumber(f.maxPages, DEFAULT_FILTER_SETTINGS.maxPages),
      mutedKeywords: Array.isArray(f.mutedKeywords)
        ? f.mutedKeywords.filter((k): k is string => typeof k === 'string')
        : DEFAULT_FILTER_SETTINGS.mutedKeywords,
    },

    filterProfiles: Array.isArray(s.filterProfiles)
      ? s.filterProfiles.filter(
          (p): p is FilterProfile =>
            isRecord(p) &&
            typeof p.id === 'string' &&
            typeof p.name === 'string' &&
            isRecord(p.filters) &&
            typeof p.updatedAt === 'number'
        )
      : [],
    activeFilterProfileId:
      typeof s.activeFilterProfileId === 'string' ? s.activeFilterProfileId : null,

    // PIN material survives as-is; only its presence is meaningful here.
    pinSalt: typeof s.pinSalt === 'string' ? s.pinSalt : undefined,
    pinDerived: typeof s.pinDerived === 'string' ? s.pinDerived : undefined,
  };
}

function normaliseLibrary(raw: unknown): LibraryState {
  const s = isRecord(raw) ? raw : {};
  return {
    localFavorites: Array.isArray(s.localFavorites) ? s.localFavorites : [],
    history: Array.isArray(s.history) ? s.history : [],
    collections: Array.isArray(s.collections) ? s.collections : [],
    downloads: Array.isArray(s.downloads) ? s.downloads : [],
  };
}

async function readJsonSafe(filePath: string): Promise<unknown> {
  try {
    return JSON.parse(await fsp.readFile(filePath, 'utf8'));
  } catch {
    return {};
  }
}

// ── Store ─────────────────────────────────────────────────────────────────

export class LocalStore {
  readonly dirs: AppDirectories;

  private settings: StoredSettings;
  private library: LibraryState;

  /** Per-file serialized write queue — see `scheduleWrite`. */
  private readonly writeQueues = new Map<string, Promise<void>>();
  private readonly settingsListeners = new Set<SettingsListener>();
  private readonly libraryListeners = new Set<LibraryListener>();

  constructor(options: LocalStoreOptions = {}) {
    this.dirs = options.directories ?? getAppDirectories(options.rootDir);
    // Instant in-memory defaults — no sync disk I/O before first paint.
    this.settings = defaultSettings(this.dirs);
    this.library = defaultLibrary();
  }

  async init(): Promise<void> {
    await Promise.all([
      fsp.mkdir(this.dirs.configDir, { recursive: true }),
      fsp.mkdir(this.dirs.dataDir, { recursive: true }),
      fsp.mkdir(this.dirs.downloadsDir, { recursive: true }),
    ]);

    const [loadedSettings, loadedLibrary] = await Promise.all([
      readJsonSafe(this.dirs.settingsFile),
      readJsonSafe(this.dirs.libraryFile),
    ]);

    this.settings = normaliseSettings(loadedSettings, this.dirs);
    this.library = normaliseLibrary(loadedLibrary);
  }

  // ── Persistence ─────────────────────────────────────────────────────────

  /**
   * Queue a write, serialized per file.
   *
   * Serialization matters: two rapid updates would otherwise race and the
   * earlier snapshot could land last. Writes are non-blocking to the caller.
   */
  private scheduleWrite(filePath: string, snapshot: string): void {
    const previous = this.writeQueues.get(filePath) ?? Promise.resolve();
    const next = previous
      .catch(() => undefined)
      .then(async () => {
        const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
        await fsp.writeFile(tmp, snapshot, 'utf8');
        await fsp.rename(tmp, filePath);
      })
      .catch(() => {
        // A background flush failure must not break the in-memory state.
      });
    this.writeQueues.set(filePath, next);
  }

  private persistSettings(): void {
    this.scheduleWrite(this.dirs.settingsFile, JSON.stringify(this.settings, null, 2));
  }

  private persistLibrary(): void {
    this.scheduleWrite(this.dirs.libraryFile, JSON.stringify(this.library, null, 2));
  }

  /** Wait for every queued write to settle. Call before exiting. */
  async flushAll(): Promise<void> {
    await Promise.all(this.writeQueues.values());
  }

  // ── Change notification ─────────────────────────────────────────────────

  onSettingsChanged(listener: SettingsListener): () => void {
    this.settingsListeners.add(listener);
    return () => this.settingsListeners.delete(listener);
  }

  onLibraryChanged(listener: LibraryListener): () => void {
    this.libraryListeners.add(listener);
    return () => this.libraryListeners.delete(listener);
  }

  private emitSettings(): void {
    const snapshot = this.getSettings();
    for (const l of this.settingsListeners) {
      try {
        l(snapshot);
      } catch {
        // A broken listener must not prevent the others being notified.
      }
    }
  }

  private emitLibrary(): void {
    const snapshot = this.getLibrary();
    for (const l of this.libraryListeners) {
      try {
        l(snapshot);
      } catch {
        /* ignore */
      }
    }
  }

  // ── Settings ────────────────────────────────────────────────────────────

  /**
   * Public settings view. **PIN material is stripped** — it must never reach
   * the renderer.
   */
  getSettings(): AppSettings {
    const { pinSalt: _salt, pinDerived: _derived, ...publicSettings } = this.settings;
    return publicSettings;
  }

  /** Shallow-merge a patch; nested settings objects merge rather than replace. */
  updateSettings(patch: Partial<AppSettings>): AppSettings {
    this.settings = {
      ...this.settings,
      ...patch,
      downloadQueue: patch.downloadQueue
        ? { ...this.settings.downloadQueue, ...patch.downloadQueue }
        : this.settings.downloadQueue,
      reader: patch.reader ? { ...this.settings.reader, ...patch.reader } : this.settings.reader,
      filters: patch.filters ? { ...this.settings.filters, ...patch.filters } : this.settings.filters,
    };
    this.persistSettings();
    this.emitSettings();
    return this.getSettings();
  }

  // ── Filter profiles ─────────────────────────────────────────────────────

  /**
   * Save the current filter set as a named profile.
   * Passing `profileId` overwrites that profile instead of creating a new one.
   */
  saveFilterProfile(name: string, profileId?: string): AppSettings {
    const trimmed = name.trim();
    if (!trimmed) return this.getSettings();

    // Deep snapshot so later edits to live filters don't mutate the profile.
    const snapshot = JSON.parse(JSON.stringify(this.settings.filters));

    if (profileId) {
      const existing = this.settings.filterProfiles.find((p) => p.id === profileId);
      if (existing) {
        existing.name = trimmed;
        existing.filters = snapshot;
        existing.updatedAt = Date.now();
        this.settings.activeFilterProfileId = existing.id;
        this.persistSettings();
        this.emitSettings();
        return this.getSettings();
      }
    }

    const created: FilterProfile = {
      id: crypto.randomUUID(),
      name: trimmed,
      filters: snapshot,
      updatedAt: Date.now(),
    };
    this.settings.filterProfiles.push(created);
    this.settings.activeFilterProfileId = created.id;
    this.persistSettings();
    this.emitSettings();
    return this.getSettings();
  }

  applyFilterProfile(profileId: string): AppSettings {
    const profile = this.settings.filterProfiles.find((p) => p.id === profileId);
    if (!profile) return this.getSettings();

    this.settings.filters = JSON.parse(JSON.stringify(profile.filters));
    this.settings.activeFilterProfileId = profile.id;
    this.persistSettings();
    this.emitSettings();
    return this.getSettings();
  }

  renameFilterProfile(profileId: string, newName: string): AppSettings {
    const trimmed = newName.trim();
    const profile = this.settings.filterProfiles.find((p) => p.id === profileId);
    if (!profile || !trimmed) return this.getSettings();

    profile.name = trimmed;
    profile.updatedAt = Date.now();
    this.persistSettings();
    this.emitSettings();
    return this.getSettings();
  }

  deleteFilterProfile(profileId: string): AppSettings {
    this.settings.filterProfiles = this.settings.filterProfiles.filter((p) => p.id !== profileId);
    if (this.settings.activeFilterProfileId === profileId) {
      this.settings.activeFilterProfileId = null;
    }
    this.persistSettings();
    this.emitSettings();
    return this.getSettings();
  }

  // ── Privacy PIN ─────────────────────────────────────────────────────────

  /** Derive and store a PIN. Returns false for a PIN below the minimum length. */
  async setPin(pin: string): Promise<boolean> {
    const clean = pin.trim();
    if (clean.length < PIN_MIN_LENGTH) return false;

    const salt = crypto.randomBytes(16).toString('hex');
    const derived = (
      await pbkdf2Async(clean, salt, PIN_ITERATIONS, PIN_KEY_LENGTH, PIN_DIGEST)
    ).toString('hex');

    this.settings.pinSalt = salt;
    this.settings.pinDerived = derived;
    this.settings.pinEnabled = true;
    this.persistSettings();
    this.emitSettings();
    return true;
  }

  /**
   * Check a PIN. Returns true when no PIN is configured, so an unconfigured
   * install never blocks.
   */
  async verifyPin(pin: string): Promise<boolean> {
    const { pinEnabled, pinSalt, pinDerived } = this.settings;
    if (!pinEnabled || !pinSalt || !pinDerived) return true;

    const attempt = await pbkdf2Async(pin.trim(), pinSalt, PIN_ITERATIONS, PIN_KEY_LENGTH, PIN_DIGEST);
    const expected = Buffer.from(pinDerived, 'hex');

    // Constant-time compare — never short-circuit on a secret.
    if (attempt.length !== expected.length) return false;
    return crypto.timingSafeEqual(attempt, expected);
  }

  clearPin(): boolean {
    this.settings.pinEnabled = false;
    delete this.settings.pinSalt;
    delete this.settings.pinDerived;
    this.persistSettings();
    this.emitSettings();
    return true;
  }

  // ── Library ─────────────────────────────────────────────────────────────

  getLibrary(): LibraryState {
    return this.library;
  }

  toggleLocalFavorite(item: Omit<LocalFavoriteItem, 'addedAt'>): LibraryState {
    const idx = this.library.localFavorites.findIndex((f) => f.galleryId === item.galleryId);
    if (idx >= 0) {
      this.library.localFavorites.splice(idx, 1);
    } else {
      this.library.localFavorites.unshift({ ...item, addedAt: Date.now() });
    }
    this.persistLibrary();
    this.emitLibrary();
    return this.getLibrary();
  }

  /** Record a read, de-duplicating the gallery and keeping the newest first. */
  recordHistory(item: Omit<ReadingHistoryItem, 'lastReadAt'>): LibraryState {
    const rest = this.library.history.filter((h) => h.galleryId !== item.galleryId);
    rest.unshift({ ...item, lastReadAt: Date.now() });
    this.library.history = rest.slice(0, HISTORY_LIMIT);
    this.persistLibrary();
    this.emitLibrary();
    return this.getLibrary();
  }

  clearHistory(): LibraryState {
    this.library.history = [];
    this.persistLibrary();
    this.emitLibrary();
    return this.getLibrary();
  }

  // ── Collections ─────────────────────────────────────────────────────────

  createCollection(name: string): LibraryState {
    const trimmed = name.trim();
    if (!trimmed) return this.getLibrary();

    this.library.collections.push({
      id: crypto.randomUUID(),
      name: trimmed,
      galleryIds: [],
      items: [],
      createdAt: Date.now(),
    });
    this.persistLibrary();
    this.emitLibrary();
    return this.getLibrary();
  }

  renameCollection(id: string, name: string): LibraryState {
    const trimmed = name.trim();
    const col = this.library.collections.find((c) => c.id === id);
    if (!col || !trimmed) return this.getLibrary();

    col.name = trimmed;
    this.persistLibrary();
    this.emitLibrary();
    return this.getLibrary();
  }

  deleteCollection(id: string): LibraryState {
    this.library.collections = this.library.collections.filter((c) => c.id !== id);
    this.persistLibrary();
    this.emitLibrary();
    return this.getLibrary();
  }

  toggleCollectionItem(
    collectionId: string,
    item: { galleryId: number; title?: string; thumbnailUrl?: string; numPages?: number }
  ): LibraryState {
    const col = this.library.collections.find((c) => c.id === collectionId);
    if (!col) return this.getLibrary();

    if (!Array.isArray(col.items)) col.items = [];
    const idx = col.galleryIds.indexOf(item.galleryId);

    if (idx >= 0) {
      col.galleryIds.splice(idx, 1);
      col.items = col.items.filter((x) => x.galleryId !== item.galleryId);
    } else {
      col.galleryIds.unshift(item.galleryId);
      const entry: CollectionGalleryItem = {
        galleryId: item.galleryId,
        title: item.title ?? `#${item.galleryId}`,
        thumbnailUrl: item.thumbnailUrl ?? '',
        numPages: item.numPages ?? 0,
        addedAt: Date.now(),
      };
      col.items = [entry, ...col.items.filter((x) => x.galleryId !== item.galleryId)];
    }

    this.persistLibrary();
    this.emitLibrary();
    return this.getLibrary();
  }

  /**
   * Reorder a collection's contents.
   *
   * Ids not currently in the collection are ignored, and any member the caller
   * omitted is appended at the end so reordering can never silently drop items.
   */
  reorderCollection(collectionId: string, orderedGalleryIds: number[]): LibraryState {
    const col = this.library.collections.find((c) => c.id === collectionId);
    if (!col) return this.getLibrary();

    const allowed = new Set(col.galleryIds);
    const cleaned = orderedGalleryIds.filter((id) => allowed.has(id));
    for (const id of col.galleryIds) {
      if (!cleaned.includes(id)) cleaned.push(id);
    }
    col.galleryIds = cleaned;

    if (Array.isArray(col.items)) {
      const byId = new Map(col.items.map((x) => [x.galleryId, x]));
      col.items = cleaned
        .map((id) => byId.get(id))
        .filter((x): x is CollectionGalleryItem => Boolean(x));
    }

    this.persistLibrary();
    this.emitLibrary();
    return this.getLibrary();
  }

  /**
   * Merge imported collections into the library.
   *
   * Matched by case-insensitive name; on a match, gallery ids are unioned and
   * existing entries win on conflict. Returns how many *new* collections were
   * created, which is what the UI reports as "imported".
   */
  mergeImportedCollections(incoming: unknown): number {
    if (!Array.isArray(incoming)) return 0;
    let createdCount = 0;

    for (const raw of incoming) {
      if (!isRecord(raw)) continue;

      const name = typeof raw.name === 'string' ? raw.name.trim() : '';
      if (!name) continue;

      const galleryIds = Array.isArray(raw.galleryIds)
        ? Array.from(new Set(raw.galleryIds.filter((n): n is number => typeof n === 'number' && n > 0)))
        : [];

      const items: CollectionGalleryItem[] = Array.isArray(raw.items)
        ? raw.items
            .filter(
              (x): x is CollectionGalleryItem =>
                isRecord(x) && typeof x.galleryId === 'number' && x.galleryId > 0
            )
            .map((x) => ({
              galleryId: x.galleryId as number,
              title: typeof x.title === 'string' ? x.title : `#${x.galleryId}`,
              thumbnailUrl: typeof x.thumbnailUrl === 'string' ? x.thumbnailUrl : '',
              numPages: typeof x.numPages === 'number' ? x.numPages : 0,
              addedAt: typeof x.addedAt === 'number' ? x.addedAt : Date.now(),
            }))
        : [];

      const existing = this.library.collections.find(
        (c) => c.name.toLowerCase() === name.toLowerCase()
      );

      if (existing) {
        const mergedIds = Array.from(new Set([...existing.galleryIds, ...galleryIds]));
        existing.galleryIds = mergedIds;

        const itemMap = new Map((existing.items ?? []).map((x) => [x.galleryId, x]));
        for (const it of items) {
          if (!itemMap.has(it.galleryId)) itemMap.set(it.galleryId, it);
        }
        existing.items = mergedIds
          .map((id) => itemMap.get(id))
          .filter((x): x is CollectionGalleryItem => Boolean(x));
      } else {
        this.library.collections.push({
          id: crypto.randomUUID(),
          name,
          galleryIds,
          items,
          createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now(),
        });
        createdCount++;
      }
    }

    this.persistLibrary();
    this.emitLibrary();
    return createdCount;
  }

  // ── Downloads ───────────────────────────────────────────────────────────

  /** Insert or replace the record for a gallery, newest first. */
  upsertDownload(record: DownloadedGallery): LibraryState {
    const others = this.library.downloads.filter((d) => d.galleryId !== record.galleryId);
    others.unshift(record);
    this.library.downloads = others;
    this.persistLibrary();
    this.emitLibrary();
    return this.getLibrary();
  }

  removeDownload(galleryId: number): LibraryState {
    this.library.downloads = this.library.downloads.filter((d) => d.galleryId !== galleryId);
    this.persistLibrary();
    this.emitLibrary();
    return this.getLibrary();
  }

  // ── Misc ────────────────────────────────────────────────────────────────

  /** Synchronous existence check, used by the local-file protocol guard. */
  fileExists(p: string): boolean {
    return fs.existsSync(p);
  }
}

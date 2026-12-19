/**
 * The IPC contract between the main process and the renderer.
 *
 * Three things live here and nowhere else:
 *
 *  1. **Channel names** — one constant registry. The main process registers
 *     handlers against these and the preload forwards to them. No string
 *     literals anywhere else, so a rename is a compile-time change.
 *  2. **Event channels** — what the main process pushes without being asked.
 *  3. **The desktop bridge** — the exact object `contextBridge` exposes as
 *     `window.desktop`. This is the renderer's entire view of the OS: anything
 *     not on this interface is unreachable from the UI. That is the security
 *     boundary, so it is kept explicit and narrow.
 *
 * Isomorphic: no `electron`, no `node:*`, no DOM.
 */
import type {
  AdShieldStats,
  AppInfo,
  AppSettings,
  AuthState,
  CacheStats,
  DownloadFormat,
  DownloadProgress,
  LibraryState,
  NhCdnConfig,
  NhComment,
  NhFeedPageRequest,
  NhFeedPageResponse,
  NhGalleryDetail,
  NhGalleryListResponse,
  NhGallerySummary,
  NhSortOrder,
  NhTag,
  NhTagType,
} from './types';

/** Registry of every request/response IPC channel, grouped by feature. */
export const IpcChannel = {
  app: {
    info: 'app:info',
    openExternal: 'app:openExternal',
    quit: 'app:quit',
  },

  window: {
    minimize: 'win:minimize',
    maximize: 'win:maximize',
    close: 'win:close',
  },

  api: {
    cdn: 'api:cdn',
    popular: 'api:popular',
    latest: 'api:latest',
    search: 'api:search',
    tagged: 'api:tagged',
    feedPage: 'api:feedPage',
    gallery: 'api:gallery',
    related: 'api:related',
    comments: 'api:comments',
    random: 'api:random',
    tagsAutocomplete: 'api:tags:autocomplete',
    tagsByType: 'api:tags:byType',
    tagsByIds: 'api:tags:byIds',
    cacheStats: 'api:cacheStats',
  },

  auth: {
    state: 'auth:state',
    loginApiKey: 'auth:loginApiKey',
    openApiKeysPage: 'auth:openApiKeysPage',
    logout: 'auth:logout',
    favoritesList: 'auth:favorites:list',
    favoriteToggle: 'auth:favorite:toggle',
    blacklistSync: 'auth:blacklist:sync',
    blacklistUpdate: 'auth:blacklist:update',
    cloudflareVerifyWindow: 'cf:verifyWindow',
  },

  settings: {
    get: 'settings:get',
    update: 'settings:update',
    pickDownloadDir: 'settings:pickDownloadDir',
    filterProfileSave: 'filters:profile:save',
    filterProfileApply: 'filters:profile:apply',
    filterProfileRename: 'filters:profile:rename',
    filterProfileDelete: 'filters:profile:delete',
    privacySetPin: 'privacy:setPin',
    privacyVerifyPin: 'privacy:verifyPin',
    privacyClearPin: 'privacy:clearPin',
  },

  library: {
    get: 'library:get',
    toggleLocalFav: 'library:toggleLocalFav',
    recordHistory: 'library:recordHistory',
    clearHistory: 'library:clearHistory',
    createCollection: 'library:createCollection',
    renameCollection: 'library:renameCollection',
    deleteCollection: 'library:deleteCollection',
    toggleCollectionItem: 'library:toggleCollectionItem',
    reorderCollection: 'library:reorderCollection',
    exportCollections: 'library:exportCollections',
    importCollections: 'library:importCollections',
  },

  downloads: {
    start: 'download:start',
    cancel: 'download:cancel',
    retry: 'download:retry',
    clearFinished: 'download:clearFinished',
    remove: 'download:remove',
    openFolder: 'download:openFolder',
    listPages: 'download:listPages',
    openOffline: 'download:openOffline',
    active: 'download:active',
  },

  adshield: {
    stats: 'adshield:stats',
    toggle: 'adshield:toggle',
  },
} as const;

/** Channels the main process pushes to the renderer without being asked. */
export const IpcEvent = {
  downloadProgress: 'evt:download:progress',
  authChanged: 'evt:auth:changed',
  cloudflareRequired: 'evt:cloudflare:required',
  adshieldUpdated: 'evt:adshield:updated',
  bossKey: 'evt:bossKey',
  settingsChanged: 'evt:settings:changed',
  libraryChanged: 'evt:library:changed',
  deepLink: 'evt:deep-link',
} as const;

/** Maps each event channel to the payload it broadcasts. */
export interface IpcEventMap {
  [IpcEvent.downloadProgress]: DownloadProgress;
  [IpcEvent.authChanged]: AuthState;
  [IpcEvent.cloudflareRequired]: void;
  [IpcEvent.adshieldUpdated]: AdShieldStats;
  [IpcEvent.bossKey]: void;
  [IpcEvent.settingsChanged]: AppSettings;
  [IpcEvent.libraryChanged]: LibraryState;
  [IpcEvent.deepLink]: string;
}

export type EventChannel = keyof IpcEventMap;

/**
 * The surface `contextBridge` exposes as `window.desktop`.
 *
 * Grouped by feature to match the channel registry. Every method returns a
 * promise because all of it crosses the process boundary.
 */
export interface DesktopBridge {
  app: {
    getInfo: () => Promise<AppInfo>;
    openExternal: (url: string) => Promise<boolean>;
    quit: () => Promise<void>;
  };

  window: {
    minimize: () => Promise<void>;
    maximize: () => Promise<void>;
    close: () => Promise<void>;
  };

  api: {
    getCdn: () => Promise<NhCdnConfig>;
    getPopular: () => Promise<NhGallerySummary[]>;
    getLatest: (page?: number) => Promise<NhGalleryListResponse>;
    search: (query: string, sort?: NhSortOrder, page?: number) => Promise<NhGalleryListResponse>;
    getTagged: (tagId: number, sort?: NhSortOrder, page?: number) => Promise<NhGalleryListResponse>;
    getFeedPage: (req: NhFeedPageRequest) => Promise<NhFeedPageResponse>;
    getGallery: (id: number) => Promise<NhGalleryDetail>;
    getRelated: (id: number) => Promise<NhGallerySummary[]>;
    getComments: (id: number, page?: number) => Promise<NhComment[]>;
    getRandom: () => Promise<NhGalleryDetail>;
    autocompleteTags: (query: string, type?: NhTagType | null, limit?: number) => Promise<NhTag[]>;
    getTagsByType: (tagType: NhTagType, sort?: 'popular' | 'name', page?: number) => Promise<NhTag[]>;
    getTagsByIds: (ids: number[]) => Promise<NhTag[]>;
    getCacheStats: () => Promise<CacheStats>;
  };

  auth: {
    getState: () => Promise<AuthState>;
    loginWithApiKey: (apiKey: string) => Promise<AuthState>;
    openApiKeysPage: () => Promise<void>;
    logout: () => Promise<AuthState>;
    getFavorites: (page?: number, query?: string) => Promise<NhGalleryListResponse>;
    toggleFavorite: (galleryId: number, favorite: boolean) => Promise<boolean>;
    syncBlacklist: () => Promise<NhTag[]>;
    updateAccountBlacklist: (added: number[], removed: number[]) => Promise<number[]>;
    openCloudflareVerify: () => Promise<{ verified: boolean }>;
  };

  settings: {
    get: () => Promise<AppSettings>;
    update: (patch: Partial<AppSettings>) => Promise<AppSettings>;
    pickDownloadDir: () => Promise<string | null>;
    saveFilterProfile: (name: string, profileId?: string) => Promise<AppSettings>;
    applyFilterProfile: (profileId: string) => Promise<AppSettings>;
    renameFilterProfile: (profileId: string, newName: string) => Promise<AppSettings>;
    deleteFilterProfile: (profileId: string) => Promise<AppSettings>;
    setPin: (pin: string) => Promise<boolean>;
    verifyPin: (pin: string) => Promise<boolean>;
    clearPin: () => Promise<boolean>;
  };

  library: {
    get: () => Promise<LibraryState>;
    toggleLocalFavorite: (item: {
      galleryId: number;
      title: string;
      thumbnailUrl: string;
      numPages: number;
    }) => Promise<LibraryState>;
    recordHistory: (item: {
      galleryId: number;
      title: string;
      thumbnailUrl: string;
      numPages: number;
      lastPage: number;
    }) => Promise<LibraryState>;
    clearHistory: () => Promise<LibraryState>;
    createCollection: (name: string) => Promise<LibraryState>;
    renameCollection: (id: string, name: string) => Promise<LibraryState>;
    deleteCollection: (id: string) => Promise<LibraryState>;
    toggleCollectionItem: (
      collectionId: string,
      item: { galleryId: number; title?: string; thumbnailUrl?: string; numPages?: number }
    ) => Promise<LibraryState>;
    reorderCollection: (collectionId: string, orderedGalleryIds: number[]) => Promise<LibraryState>;
    exportCollections: () => Promise<{ exported: boolean; count: number; path?: string }>;
    importCollections: () => Promise<{ imported: boolean; count: number; library?: LibraryState }>;
  };

  downloads: {
    start: (gallery: NhGalleryDetail, format?: DownloadFormat) => Promise<void>;
    cancel: (galleryId: number) => Promise<void>;
    retry: (galleryId: number) => Promise<void>;
    clearFinished: () => Promise<DownloadProgress[]>;
    remove: (galleryId: number) => Promise<LibraryState>;
    openFolder: (galleryId: number) => Promise<void>;
    listOfflinePages: (galleryId: number) => Promise<string[]>;
    openOfflineGallery: (galleryId: number) => Promise<NhGalleryDetail | null>;
    getActive: () => Promise<DownloadProgress[]>;
  };

  adshield: {
    getStats: () => Promise<AdShieldStats>;
    toggle: (enabled: boolean) => Promise<AdShieldStats>;
  };

  /**
   * Subscribe to a push channel. Returns an unsubscribe function — callers
   * must use it, or handlers accumulate across renders.
   */
  on: {
    downloadProgress: (cb: (progress: DownloadProgress) => void) => () => void;
    authChanged: (cb: (state: AuthState) => void) => () => void;
    cloudflareRequired: (cb: () => void) => () => void;
    adshieldUpdated: (cb: (stats: AdShieldStats) => void) => () => void;
    bossKey: (cb: () => void) => () => void;
    settingsChanged: (cb: (settings: AppSettings) => void) => () => void;
    libraryChanged: (cb: (library: LibraryState) => void) => () => void;
    deepLink: (cb: (url: string) => void) => () => void;
  };
}

declare global {
  interface Window {
    /** Populated by `src/preload/index.ts`. Undefined if the preload failed. */
    desktop?: DesktopBridge;
  }
}

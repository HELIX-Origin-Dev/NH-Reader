/**
 * Preload script — the security boundary between the renderer and the OS.
 *
 * This is the only code that touches both `ipcRenderer` and the page. It
 * publishes a single typed object on `window.desktop` (see `DesktopBridge` in
 * `src/shared/ipc.ts`) and nothing else.
 *
 * Because `contextIsolation` stays on and `nodeIntegration` stays off, this
 * file is the complete attack surface for renderer content — keep it thin and
 * keep every channel name sourced from the shared registry rather than
 * hand-written here.
 */
import { contextBridge, ipcRenderer } from 'electron';
import { IpcChannel, IpcEvent } from '../shared/ipc';
import type { DesktopBridge, IpcEventMap } from '../shared/ipc';
import type {
  AppSettings,
  DownloadFormat,
  NhGalleryDetail,
  NhSortOrder,
  NhTagType,
} from '../shared/types';

/** Invoke a request/response channel. */
function invoke<T>(channel: string, payload?: unknown): Promise<T> {
  return ipcRenderer.invoke(channel, payload) as Promise<T>;
}

/**
 * Subscribe to a push channel and return an unsubscribe function.
 * The wrapper is essential — without removal, handlers leak across renders.
 */
function subscribe<C extends keyof IpcEventMap>(
  channel: C,
  listener: (payload: IpcEventMap[C]) => void
): () => void {
  const wrapped = (_event: Electron.IpcRendererEvent, payload: IpcEventMap[C]) => listener(payload);
  ipcRenderer.on(channel, wrapped);
  return () => {
    ipcRenderer.removeListener(channel, wrapped);
  };
}

const bridge: DesktopBridge = {
  app: {
    getInfo: () => invoke(IpcChannel.app.info),
    openExternal: (url: string) => invoke(IpcChannel.app.openExternal, { url }),
    quit: () => invoke(IpcChannel.app.quit),
  },

  window: {
    minimize: () => invoke(IpcChannel.window.minimize),
    maximize: () => invoke(IpcChannel.window.maximize),
    close: () => invoke(IpcChannel.window.close),
  },

  api: {
    getCdn: () => invoke(IpcChannel.api.cdn),
    getPopular: () => invoke(IpcChannel.api.popular),
    getLatest: (page?: number) => invoke(IpcChannel.api.latest, { page }),
    search: (query: string, sort?: NhSortOrder, page?: number) =>
      invoke(IpcChannel.api.search, { query, sort, page }),
    getTagged: (tagId: number, sort?: NhSortOrder, page?: number) =>
      invoke(IpcChannel.api.tagged, { tagId, sort, page }),
    getGallery: (id: number) => invoke(IpcChannel.api.gallery, { id }),
    getRelated: (id: number) => invoke(IpcChannel.api.related, { id }),
    getComments: (id: number, page?: number) => invoke(IpcChannel.api.comments, { id, page }),
    getRandom: () => invoke(IpcChannel.api.random),
    autocompleteTags: (query: string, type?: NhTagType | null, limit?: number) =>
      invoke(IpcChannel.api.tagsAutocomplete, { query, type: type ?? null, limit }),
    getTagsByType: (tagType: NhTagType, sort?: 'popular' | 'name', page?: number) =>
      invoke(IpcChannel.api.tagsByType, { tagType, sort, page }),
    getTagsByIds: (ids: number[]) => invoke(IpcChannel.api.tagsByIds, { ids }),
    getCacheStats: () => invoke(IpcChannel.api.cacheStats),
  },

  auth: {
    getState: () => invoke(IpcChannel.auth.state),
    loginWithApiKey: (apiKey: string) => invoke(IpcChannel.auth.loginApiKey, { apiKey }),
    openApiKeysPage: () => invoke(IpcChannel.auth.openApiKeysPage),
    logout: () => invoke(IpcChannel.auth.logout),
    getFavorites: (page?: number, query?: string) =>
      invoke(IpcChannel.auth.favoritesList, { page, query }),
    toggleFavorite: (galleryId: number, favorite: boolean) =>
      invoke(IpcChannel.auth.favoriteToggle, { galleryId, favorite }),
    syncBlacklist: () => invoke(IpcChannel.auth.blacklistSync),
    updateAccountBlacklist: (added: number[], removed: number[]) =>
      invoke(IpcChannel.auth.blacklistUpdate, { added, removed }),
    openCloudflareVerify: () => invoke(IpcChannel.auth.cloudflareVerifyWindow),
  },

  settings: {
    get: () => invoke(IpcChannel.settings.get),
    update: (patch: Partial<AppSettings>) => invoke(IpcChannel.settings.update, patch),
    pickDownloadDir: () => invoke(IpcChannel.settings.pickDownloadDir),
    saveFilterProfile: (name: string, profileId?: string) =>
      invoke(IpcChannel.settings.filterProfileSave, { name, profileId }),
    applyFilterProfile: (profileId: string) =>
      invoke(IpcChannel.settings.filterProfileApply, { profileId }),
    renameFilterProfile: (profileId: string, newName: string) =>
      invoke(IpcChannel.settings.filterProfileRename, { profileId, newName }),
    deleteFilterProfile: (profileId: string) =>
      invoke(IpcChannel.settings.filterProfileDelete, { profileId }),
    setPin: (pin: string) => invoke(IpcChannel.settings.privacySetPin, { pin }),
    verifyPin: (pin: string) => invoke(IpcChannel.settings.privacyVerifyPin, { pin }),
    clearPin: () => invoke(IpcChannel.settings.privacyClearPin),
  },

  library: {
    get: () => invoke(IpcChannel.library.get),
    toggleLocalFavorite: (item) => invoke(IpcChannel.library.toggleLocalFav, item),
    recordHistory: (item) => invoke(IpcChannel.library.recordHistory, item),
    clearHistory: () => invoke(IpcChannel.library.clearHistory),
    createCollection: (name: string) => invoke(IpcChannel.library.createCollection, { name }),
    renameCollection: (id: string, name: string) =>
      invoke(IpcChannel.library.renameCollection, { id, name }),
    deleteCollection: (id: string) => invoke(IpcChannel.library.deleteCollection, { id }),
    toggleCollectionItem: (collectionId, item) =>
      invoke(IpcChannel.library.toggleCollectionItem, { collectionId, item }),
    reorderCollection: (collectionId, orderedGalleryIds) =>
      invoke(IpcChannel.library.reorderCollection, { collectionId, orderedGalleryIds }),
    exportCollections: () => invoke(IpcChannel.library.exportCollections),
    importCollections: () => invoke(IpcChannel.library.importCollections),
  },

  downloads: {
    start: (gallery: NhGalleryDetail, format?: DownloadFormat) =>
      invoke(IpcChannel.downloads.start, { gallery, format }),
    cancel: (galleryId: number) => invoke(IpcChannel.downloads.cancel, { galleryId }),
    retry: (galleryId: number) => invoke(IpcChannel.downloads.retry, { galleryId }),
    clearFinished: () => invoke(IpcChannel.downloads.clearFinished),
    remove: (galleryId: number) => invoke(IpcChannel.downloads.remove, { galleryId }),
    openFolder: (galleryId: number) => invoke(IpcChannel.downloads.openFolder, { galleryId }),
    listOfflinePages: (galleryId: number) => invoke(IpcChannel.downloads.listPages, { galleryId }),
    openOfflineGallery: (galleryId: number) =>
      invoke(IpcChannel.downloads.openOffline, { galleryId }),
    getActive: () => invoke(IpcChannel.downloads.active),
  },

  adshield: {
    getStats: () => invoke(IpcChannel.adshield.stats),
    toggle: (enabled: boolean) => invoke(IpcChannel.adshield.toggle, { enabled }),
  },

  on: {
    downloadProgress: (cb) => subscribe(IpcEvent.downloadProgress, cb),
    authChanged: (cb) => subscribe(IpcEvent.authChanged, cb),
    cloudflareRequired: (cb) => subscribe(IpcEvent.cloudflareRequired, cb),
    adshieldUpdated: (cb) => subscribe(IpcEvent.adshieldUpdated, cb),
    bossKey: (cb) => subscribe(IpcEvent.bossKey, cb),
    settingsChanged: (cb) => subscribe(IpcEvent.settingsChanged, cb),
    libraryChanged: (cb) => subscribe(IpcEvent.libraryChanged, cb),
  },
};

contextBridge.exposeInMainWorld('desktop', bridge);

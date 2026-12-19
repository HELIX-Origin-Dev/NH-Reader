/**
 * Registers IPC handlers in the main process.
 *
 * One place owns the mapping from `IpcChannel` to behaviour, mirroring
 * `src/shared/ipc.ts` which owns the names and shapes. Adding a capability is:
 * declare it in the shared contract, implement it in a service, register it
 * here, wrap it in preload.
 *
 * Handlers stay thin: they validate the payload shape and delegate to a
 * service. Business rules belong in the service, not here — this file should
 * read as a table of routes.
 */
import { BrowserWindow, app, dialog, ipcMain, shell } from 'electron';
import { IpcChannel, IpcEvent, type EventChannel, type IpcEventMap } from '../../shared/ipc';
import type {
  AppInfo,
  AppSettings,
  AuthState,
  DownloadFormat,
  DownloadProgress,
  LibraryState,
  NhFeedPageRequest,
  NhGalleryDetail,
  NhSortOrder,
  NhTagType,
} from '../../shared/types';
import type { LocalStore } from './store';
import { NH_API_KEYS_URL, type AuthService } from './authService';
import { CloudflareChallengeError, type NhentaiClient } from './nhentaiClient';
import type { NhentaiFeedEngine } from './nhentaiFeedEngine';
import type { BrowserFetchTransport } from './browserApiEngine';
import { getPlatform } from '../platform';
import type { DownloadService } from './downloadService';
import type { AdShieldService } from './adblocker';

/** The window that sent an IPC message, for window-scoped operations. */
function senderWindow(event: Electron.IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender);
}

/** Send a payload to every open window, on a contract-declared channel. */
export function broadcastEvent<C extends EventChannel>(channel: C, payload: IpcEventMap[C]): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, payload);
  }
}

/**
 * Run an API call, turning a Cloudflare challenge into the renderer-visible
 * event the contract declares. The original error still propagates so the
 * caller sees a rejected promise, not a silent hang.
 */
async function apiCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof CloudflareChallengeError) {
      broadcastEvent(IpcEvent.cloudflareRequired, undefined);
    }
    throw err;
  }
}

// ── App info ──────────────────────────────────────────────────────────────

function registerAppInfoHandlers(): void {
  ipcMain.handle(IpcChannel.app.info, (): AppInfo => ({
    name: app.getName(),
    version: app.getVersion(),
    electron: process.versions.electron ?? '',
    chrome: process.versions.chrome ?? '',
    node: process.versions.node ?? '',
    // Deliberately the raw `process.platform` string: this *reports* the
    // platform to the renderer; it makes no behavioural decision.
    platform: process.platform,
    // The adapter's chrome decision, reported so the renderer draws window
    // controls only when the platform says `custom`.
    windowControls: getPlatform().windowChrome().controls,
    isPackaged: app.isPackaged,
  }));

  ipcMain.handle(IpcChannel.app.quit, () => {
    app.quit();
  });

  // Only http(s) may be handed to the OS browser. Never file:, never a custom
  // scheme — that would let renderer content escape the sandbox.
  ipcMain.handle(IpcChannel.app.openExternal, async (_event, payload: { url: string }) => {
    const url = String(payload?.url ?? '');
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return false;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    await shell.openExternal(parsed.href);
    return true;
  });
}

// ── Window chrome ─────────────────────────────────────────────────────────

function registerWindowHandlers(): void {
  ipcMain.handle(IpcChannel.window.minimize, (event) => {
    senderWindow(event)?.minimize();
  });

  ipcMain.handle(IpcChannel.window.maximize, (event) => {
    const win = senderWindow(event);
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });

  ipcMain.handle(IpcChannel.window.close, (event) => {
    senderWindow(event)?.close();
  });
}

// ── Settings, filter profiles and PIN ─────────────────────────────────────

function registerSettingsHandlers(store: LocalStore): void {
  ipcMain.handle(IpcChannel.settings.get, (): AppSettings => store.getSettings());

  ipcMain.handle(
    IpcChannel.settings.update,
    (_event, patch: Partial<AppSettings>): AppSettings => store.updateSettings(patch ?? {})
  );

  ipcMain.handle(
    IpcChannel.settings.pickDownloadDir,
    async (event): Promise<string | null> => {
      const win = senderWindow(event);
      const options: Electron.OpenDialogOptions = {
        properties: ['openDirectory', 'createDirectory'],
        title: 'Choose a download folder',
      };
      const result = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options);
      return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0];
    }
  );

  ipcMain.handle(
    IpcChannel.settings.filterProfileSave,
    (_event, p: { name: string; profileId?: string }): AppSettings =>
      store.saveFilterProfile(String(p?.name ?? ''), p?.profileId)
  );

  ipcMain.handle(
    IpcChannel.settings.filterProfileApply,
    (_event, p: { profileId: string }): AppSettings =>
      store.applyFilterProfile(String(p?.profileId ?? ''))
  );

  ipcMain.handle(
    IpcChannel.settings.filterProfileRename,
    (_event, p: { profileId: string; newName: string }): AppSettings =>
      store.renameFilterProfile(String(p?.profileId ?? ''), String(p?.newName ?? ''))
  );

  ipcMain.handle(
    IpcChannel.settings.filterProfileDelete,
    (_event, p: { profileId: string }): AppSettings =>
      store.deleteFilterProfile(String(p?.profileId ?? ''))
  );

  ipcMain.handle(IpcChannel.settings.privacySetPin, (_event, p: { pin: string }) =>
    store.setPin(String(p?.pin ?? ''))
  );

  ipcMain.handle(IpcChannel.settings.privacyVerifyPin, (_event, p: { pin: string }) =>
    store.verifyPin(String(p?.pin ?? ''))
  );

  ipcMain.handle(IpcChannel.settings.privacyClearPin, () => store.clearPin());

  // Keep every window in sync when settings change.
  store.onSettingsChanged((settings) => broadcastEvent(IpcEvent.settingsChanged, settings));
}

// ── Library ───────────────────────────────────────────────────────────────

function registerLibraryHandlers(store: LocalStore): void {
  ipcMain.handle(IpcChannel.library.get, (): LibraryState => store.getLibrary());

  ipcMain.handle(IpcChannel.library.toggleLocalFav, (_event, item) =>
    store.toggleLocalFavorite(item)
  );

  ipcMain.handle(IpcChannel.library.recordHistory, (_event, item) => store.recordHistory(item));

  ipcMain.handle(IpcChannel.library.clearHistory, () => store.clearHistory());

  ipcMain.handle(IpcChannel.library.createCollection, (_event, p: { name: string }) =>
    store.createCollection(String(p?.name ?? ''))
  );

  ipcMain.handle(IpcChannel.library.renameCollection, (_event, p: { id: string; name: string }) =>
    store.renameCollection(String(p?.id ?? ''), String(p?.name ?? ''))
  );

  ipcMain.handle(IpcChannel.library.deleteCollection, (_event, p: { id: string }) =>
    store.deleteCollection(String(p?.id ?? ''))
  );

  ipcMain.handle(
    IpcChannel.library.toggleCollectionItem,
    (_event, p: { collectionId: string; item: unknown }) =>
      store.toggleCollectionItem(String(p?.collectionId ?? ''), p?.item as never)
  );

  ipcMain.handle(
    IpcChannel.library.reorderCollection,
    (_event, p: { collectionId: string; orderedGalleryIds: number[] }) =>
      store.reorderCollection(String(p?.collectionId ?? ''), p?.orderedGalleryIds ?? [])
  );

  ipcMain.handle(IpcChannel.library.exportCollections, async () => {
    const result = await dialog.showSaveDialog({
      title: 'Export collections',
      defaultPath: 'nh-reader-collections.json',
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) return { exported: false, count: 0 };

    const { writeFile } = await import('node:fs/promises');
    const collections = store.getLibrary().collections;
    await writeFile(result.filePath, JSON.stringify(collections, null, 2), 'utf8');
    return { exported: true, count: collections.length, path: result.filePath };
  });

  ipcMain.handle(IpcChannel.library.importCollections, async () => {
    const result = await dialog.showOpenDialog({
      title: 'Import collections',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { imported: false, count: 0 };
    }

    const { readFile } = await import('node:fs/promises');
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(result.filePaths[0], 'utf8'));
    } catch {
      return { imported: false, count: 0 };
    }

    const count = store.mergeImportedCollections(parsed);
    return { imported: count > 0, count, library: store.getLibrary() };
  });

  store.onLibraryChanged((library) => broadcastEvent(IpcEvent.libraryChanged, library));
}

// ── API (nhentai client) ──────────────────────────────────────────────────

function registerApiHandlers(client: NhentaiClient, feedEngine: NhentaiFeedEngine): void {
  ipcMain.handle(IpcChannel.api.cdn, () => client.getCdn());
  ipcMain.handle(IpcChannel.api.popular, () => apiCall(() => client.getPopular()));

  ipcMain.handle(IpcChannel.api.latest, (_event, p: { page?: number }) =>
    apiCall(() => client.getLatest(p?.page))
  );

  ipcMain.handle(
    IpcChannel.api.search,
    (_event, p: { query?: string; sort?: NhSortOrder; page?: number }) =>
      apiCall(() => client.search(String(p?.query ?? ''), p?.sort, p?.page))
  );

  ipcMain.handle(
    IpcChannel.api.tagged,
    (_event, p: { tagId?: number; sort?: NhSortOrder; page?: number }) =>
      apiCall(() => client.getTagged(Number(p?.tagId ?? 0), p?.sort, p?.page))
  );

  ipcMain.handle(IpcChannel.api.feedPage, (_event, req: NhFeedPageRequest) =>
    apiCall(() => feedEngine.getFeedPage(req))
  );

  ipcMain.handle(IpcChannel.api.gallery, (_event, p: { id?: number }) =>
    apiCall(() => client.getGallery(Number(p?.id ?? 0)))
  );

  ipcMain.handle(IpcChannel.api.related, (_event, p: { id?: number }) =>
    apiCall(() => client.getRelated(Number(p?.id ?? 0)))
  );

  ipcMain.handle(IpcChannel.api.comments, (_event, p: { id?: number; page?: number }) =>
    apiCall(() => client.getComments(Number(p?.id ?? 0), p?.page))
  );

  ipcMain.handle(IpcChannel.api.random, () => apiCall(() => client.getRandom()));

  ipcMain.handle(
    IpcChannel.api.tagsAutocomplete,
    (_event, p: { query?: string; type?: NhTagType | null; limit?: number }) =>
      apiCall(() => client.autocompleteTags(String(p?.query ?? ''), p?.type ?? null, p?.limit))
  );

  ipcMain.handle(
    IpcChannel.api.tagsByType,
    (_event, p: { tagType?: NhTagType; sort?: 'popular' | 'name'; page?: number }) =>
      apiCall(() => client.getTagsByType(p?.tagType as NhTagType, p?.sort, p?.page))
  );

  ipcMain.handle(IpcChannel.api.tagsByIds, (_event, p: { ids?: number[] }) =>
    apiCall(() => client.getTagsByIds(Array.isArray(p?.ids) ? p.ids : []))
  );

  ipcMain.handle(IpcChannel.api.cacheStats, () => client.getCacheStats());
}

// ── Auth ──────────────────────────────────────────────────────────────────

function registerAuthHandlers(
  auth: AuthService,
  client: NhentaiClient,
  feedEngine: NhentaiFeedEngine,
  browserEngine?: BrowserFetchTransport
): void {
  ipcMain.handle(IpcChannel.auth.state, (): AuthState => auth.getState());

  // `loginWithApiKey` takes the profile fetcher as a parameter (auth must not
  // depend on the API client), so the handler closes the loop here.
  ipcMain.handle(IpcChannel.auth.loginApiKey, async (_event, p: { apiKey?: string }) => {
    const state = await auth.loginWithApiKey(String(p?.apiKey ?? ''), () => client.getCurrentUser());
    feedEngine.clear();
    // Pull the account blacklist in the background so filtering reflects it
    // immediately after sign-in; failures leave the local rules untouched.
    if (state.isAuthenticated) void client.getAccountBlacklistIds();
    return state;
  });

  ipcMain.handle(IpcChannel.auth.openApiKeysPage, async () => {
    await shell.openExternal(NH_API_KEYS_URL);
  });

  ipcMain.handle(IpcChannel.auth.logout, async () => {
    const state = await auth.logout();
    feedEngine.clear();
    return state;
  });

  ipcMain.handle(
    IpcChannel.auth.favoritesList,
    (_event, p: { page?: number; query?: string }) =>
      apiCall(() => client.getAccountFavorites(p?.page ?? 1, String(p?.query ?? '')))
  );

  ipcMain.handle(
    IpcChannel.auth.favoriteToggle,
    (_event, p: { galleryId?: number; favorite?: boolean }) =>
      apiCall(() => client.toggleAccountFavorite(Number(p?.galleryId ?? 0), Boolean(p?.favorite)))
  );

  ipcMain.handle(IpcChannel.auth.blacklistSync, () =>
    apiCall(() => client.getAccountBlacklistTags())
  );

  ipcMain.handle(
    IpcChannel.auth.blacklistUpdate,
    (_event, p: { added?: number[]; removed?: number[] }) =>
      apiCall(() =>
        client.updateAccountBlacklist(
          Array.isArray(p?.added) ? p.added : [],
          Array.isArray(p?.removed) ? p.removed : []
        )
      )
  );

  ipcMain.handle(IpcChannel.auth.cloudflareVerifyWindow, async (event) => {
    const res = await auth.openCloudflareVerifyWindow(senderWindow(event));
    if (res.verified) {
      browserEngine?.resetOrigin();
      feedEngine.clear();
    }
    return res;
  });
}

// ── Downloads ─────────────────────────────────────────────────────────────

function registerDownloadHandlers(downloads: DownloadService, store: LocalStore): void {
  ipcMain.handle(
    IpcChannel.downloads.start,
    (_event, p: { gallery?: NhGalleryDetail; format?: DownloadFormat }) => {
      if (!p?.gallery || typeof p.gallery.id !== 'number') {
        throw new Error('download:start requires a gallery payload');
      }
      return downloads.startDownload(p.gallery, p.format);
    }
  );

  ipcMain.handle(IpcChannel.downloads.cancel, (_event, p: { galleryId?: number }) => {
    downloads.cancel(Number(p?.galleryId ?? 0));
  });

  ipcMain.handle(IpcChannel.downloads.retry, (_event, p: { galleryId?: number }) => {
    downloads.retry(Number(p?.galleryId ?? 0));
  });

  ipcMain.handle(
    IpcChannel.downloads.clearFinished,
    (): DownloadProgress[] => downloads.clearFinished()
  );

  ipcMain.handle(
    IpcChannel.downloads.remove,
    (_event, p: { galleryId?: number }): LibraryState =>
      store.removeDownload(Number(p?.galleryId ?? 0))
  );

  ipcMain.handle(IpcChannel.downloads.openFolder, async (_event, p: { galleryId?: number }) => {
    const record = store
      .getLibrary()
      .downloads.find((d) => d.galleryId === Number(p?.galleryId ?? 0));
    if (!record?.outputPath) return;
    // Archives: reveal the file. Folders: open the folder itself.
    if (/\.(cbz|cbr|cb7)$/i.test(record.outputPath)) shell.showItemInFolder(record.outputPath);
    else await shell.openPath(record.outputPath);
  });

  ipcMain.handle(IpcChannel.downloads.listPages, (_event, p: { galleryId?: number }) =>
    downloads.listOfflinePages(Number(p?.galleryId ?? 0))
  );

  ipcMain.handle(IpcChannel.downloads.openOffline, (_event, p: { galleryId?: number }) =>
    downloads.openOfflineGallery(Number(p?.galleryId ?? 0))
  );

  ipcMain.handle(IpcChannel.downloads.active, (): DownloadProgress[] => downloads.getActive());
}

// ── AdShield ──────────────────────────────────────────────────────────────

function registerAdShieldHandlers(adShield: AdShieldService): void {
  ipcMain.handle(IpcChannel.adshield.stats, () => adShield.getStats());

  ipcMain.handle(IpcChannel.adshield.toggle, (_event, p: { enabled?: boolean }) =>
    adShield.setEnabled(Boolean(p?.enabled))
  );
}

// ── Registration ──────────────────────────────────────────────────────────

/** Everything the IPC layer routes to — composed once at startup. */
export interface IpcServices {
  store: LocalStore;
  auth: AuthService;
  client: NhentaiClient;
  feedEngine: NhentaiFeedEngine;
  browserEngine?: BrowserFetchTransport;
  downloads: DownloadService;
  adShield: AdShieldService;
}

export function registerIpcHandlers(services: IpcServices): void {
  const { store, auth, client, feedEngine, browserEngine, downloads, adShield } = services;

  registerAppInfoHandlers();
  registerWindowHandlers();
  registerSettingsHandlers(store);
  registerLibraryHandlers(store);
  registerApiHandlers(client, feedEngine);
  registerAuthHandlers(auth, client, feedEngine, browserEngine);
  registerDownloadHandlers(downloads, store);
  registerAdShieldHandlers(adShield);
}

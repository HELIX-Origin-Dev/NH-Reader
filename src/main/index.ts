/**
 * Electron main-process entry point.
 *
 * Owns application lifecycle and window creation. All feature behaviour lives
 * in `src/main/services/*`; this file stays about wiring and lifecycle so the
 * startup path is easy to read.
 */
import { app, BrowserWindow, globalShortcut, session, shell } from 'electron';
import path from 'node:path';
import { broadcastEvent, registerIpcHandlers } from './services/ipcHandlers';
import { IpcEvent } from '../shared/ipc';
import { getPlatform } from './platform';
import { AdShieldService } from './services/adblocker';
import { PersistentCache } from './services/apiCache';
import { AuthService } from './services/authService';
import { BossKeyService } from './services/bossKey';
import { DownloadService } from './services/downloadService';
import { NhentaiClient } from './services/nhentaiClient';
import { LocalStore } from './services/store';

/**
 * Compiled layout, relative to `dist-electron/main/`:
 *   ../preload/index.js   contextBridge
 *   ../../dist/index.html renderer bundle (production)
 */
const PRELOAD_PATH = path.join(__dirname, '..', 'preload', 'index.js');
const RENDERER_HTML = path.join(__dirname, '..', '..', 'dist', 'index.html');

/** Set by `scripts/dev/electron.mjs` when running against the Vite dev server. */
function rendererUrl(): string | null {
  return process.env.ELECTRON_RENDERER_URL ?? null;
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 600,
    show: false,
    backgroundColor: '#0A0B12',
    title: app.getName(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: PRELOAD_PATH,
      // Hard security defaults: the renderer is untrusted content.
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
    },
  });

  // Never let renderer content open a new window directly — route external
  // links through the OS browser instead.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  win.once('ready-to-show', () => win.show());

  return win;
}

async function loadRenderer(win: BrowserWindow): Promise<void> {
  const devUrl = rendererUrl();
  if (devUrl) {
    await win.loadURL(devUrl);
    win.webContents.openDevTools({ mode: 'detach' });
    return;
  }
  await win.loadFile(RENDERER_HTML);
}

// ── lifecycle ─────────────────────────────────────────────────────────────

// A second launch focuses the existing window rather than opening another one.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(async () => {
    const store = new LocalStore();
    // Load persisted state before serving requests, but never before painting —
    // the store starts from in-memory defaults so this is the only wait.
    await store.init();

    // Composition root: every service is constructed here and wired through
    // its narrow interface. Nothing below reaches for a concrete sibling.
    const adShield = new AdShieldService({
      onUpdate: (stats) => broadcastEvent(IpcEvent.adshieldUpdated, stats),
    });

    const auth = new AuthService({
      vaultFile: store.dirs.vaultFile,
      shield: adShield,
      onStateChanged: (state) => broadcastEvent(IpcEvent.authChanged, state),
    });

    const client = new NhentaiClient(auth, {
      userAgent: `nh-reader/${app.getVersion()}`,
      cache: new PersistentCache(store.dirs.cacheDir),
    });

    const downloads = new DownloadService(
      auth,
      client,
      store,
      (progress) => broadcastEvent(IpcEvent.downloadProgress, progress)
    );

    registerIpcHandlers({ store, auth, client, downloads, adShield });

    // Boss key: the hotkey is caught in the main process (it must fire while
    // the app is unfocused); the renderer decides what "hidden" looks like.
    const bossKey = new BossKeyService(
      {
        register: (accelerator, callback) => globalShortcut.register(accelerator, callback),
        unregister: (accelerator) => globalShortcut.unregister(accelerator),
      },
      () => broadcastEvent(IpcEvent.bossKey, undefined)
    );
    bossKey.apply(store.getSettings().bossKey);
    const offBossSettings = store.onSettingsChanged((next) => {
      bossKey.apply(next.bossKey);
    });
    app.on('will-quit', () => {
      offBossSettings();
      bossKey.dispose();
    });

    // Request policy covers both the UI session and the authenticated fetch
    // session — the auth window is covered via the `shield` option above.
    adShield.attachToSession(session.defaultSession);
    adShield.attachToSession(auth.getSession());

    const win = createWindow();
    await loadRenderer(win);

    // macOS convention: re-create the window when the dock icon is clicked
    // and no other windows are open.
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void loadRenderer(createWindow());
      }
    });
  });

  // Quit when all windows are closed, except on macOS — where keeping the app
  // alive is the platform convention. OS behaviour asks the platform adapter.
  app.on('window-all-closed', () => {
    if (getPlatform().id !== 'macos') app.quit();
  });
}

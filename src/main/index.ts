/**
 * Electron main-process entry point.
 *
 * Owns application lifecycle and window creation. All feature behaviour lives
 * in `src/main/services/*`; this file stays about wiring and lifecycle so the
 * startup path is easy to read.
 */
import { app, BrowserWindow, globalShortcut, nativeTheme, net, protocol, screen, session, shell } from 'electron';
import path from 'node:path';
import log, { applyLogLevel, initAppLogger } from './services/appLogger';
import { applyWindowIcon, getWindowIconImage, resolveAppIconPath } from './services/appIcon';
import { broadcastEvent, registerIpcHandlers } from './services/ipcHandlers';
import { IpcEvent } from '../shared/ipc';
import { getPlatform } from './platform';
import { AdShieldService } from './services/adblocker';
import { PersistentCache } from './services/apiCache';
import { AuthService } from './services/authService';
import { BossKeyService } from './services/bossKey';
import { DownloadService } from './services/downloadService';
import { LOCAL_SCHEME, registerLocalProtocol } from './services/localProtocol';
import { DEEP_LINK_SCHEME, parseDeepLink } from '../shared/deepLink';
import { isAllowedNavigation, shouldOpenExternal } from './services/navigationPolicy';
import { clampWindowGeometry } from './services/windowSizing';
import { NhentaiClient } from './services/nhentaiClient';
import { BrowserAPIEngine } from './services/browserApiEngine';
import { NhentaiFeedEngine } from './services/nhentaiFeedEngine';
import { APP_NAME } from './services/appDirectories';
import { LocalStore } from './services/store';

/**
 * Compiled layout, relative to `dist-electron/main/`:
 *   ../preload/index.js   contextBridge
 *   ../../dist/index.html renderer bundle (production)
 */
// Offline downloads are served to the renderer over `nh-local://` (folder
// pages from disk, CBZ pages streamed from the archive). The scheme must be
// registered as privileged before the app is ready; the handler is attached
// in `whenReady` once the store knows the allowed roots.
protocol.registerSchemesAsPrivileged([
  {
    scheme: LOCAL_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);

const PRELOAD_PATH = path.join(__dirname, '..', 'preload', 'index.js');
const RENDERER_HTML = path.join(__dirname, '..', '..', 'dist', 'index.html');

// The OS-level app/window name. Electron otherwise falls back to
// "Electron" whenever the launch context has no discoverable
// package.json (dev runs pointed at dist-electron/, shortcuts, ...),
// so set it explicitly from the canonical app name.
app.setName(APP_NAME);
if (getPlatform().id === 'windows') {
  app.setAppUserModelId('com.helixorigin.nhreader');
}

/**
 * The AdShield service, set once in `whenReady` before any window is
 * created so window-open handling can consult its block rules.
 */
let adShieldRef: AdShieldService | null = null;

/** Initial window background, resolved from the persisted colour scheme at startup. */
let windowBackground = '#090b12';

/** Set by `scripts/dev/electron.mjs` when running against the Vite dev server. */
function rendererUrl(): string | null {
  return process.env.ELECTRON_RENDERER_URL ?? null;
}

function createWindow(): BrowserWindow {
  const winIcon = getWindowIconImage();
  // Clamp to the primary work area so scaled small displays (high OS
  // scaling % on laptop panels) never get a window wider than the
  // screen; roomy/4K displays keep the familiar defaults.
  const geometry = clampWindowGeometry(screen.getPrimaryDisplay().workAreaSize);
  const win = new BrowserWindow({
    width: geometry.width,
    height: geometry.height,
    minWidth: geometry.minWidth,
    minHeight: geometry.minHeight,
    show: false,
    backgroundColor: windowBackground,
    title: app.getName(),
    icon: winIcon,
    // Per-OS chrome from the platform adapter: frameless everywhere, but
    // macOS keeps its native traffic lights (hiddenInset) while
    // Windows/Linux draw custom controls flush right in the renderer.
    ...getPlatform().windowChrome(),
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

  // Belt and braces: the `icon` option above is honoured inconsistently
  // across platforms/dev launches, so apply it explicitly (and fall back
  // to the app executable's embedded icon if no branding file was found).
  applyWindowIcon(win, winIcon);

  // Navigation policy: the window may only ever show app surface
  // (dev server / packaged renderer / nh-local). Anything else is
  // blocked here; genuine external links go to the OS browser unless
  // AdShield blocks the URL outright.
  win.webContents.on('will-navigate', (event, url) => {
    if (isAllowedNavigation(url, rendererUrl())) return;
    event.preventDefault();
    if (shouldOpenExternal(url) && !adShieldRef?.isUrlBlocked(url)) {
      void shell.openExternal(url);
    }
  });

  // Never let renderer content open a new window directly — route external
  // links through the OS browser instead (AdShield-blocked URLs are
  // swallowed silently).
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (shouldOpenExternal(url) && !adShieldRef?.isUrlBlocked(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // Renderer crash/load diagnostics — previously these failed silent.
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    log.error(`[main] did-fail-load ${errorCode} ${errorDescription} (${validatedURL})`);
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    log.error(`[main] render-process-gone: ${details.reason}`);
  });

  win.once('ready-to-show', () => {
    applyWindowIcon(win, winIcon);
    win.show();
  });

  return win;
}

async function loadRenderer(win: BrowserWindow): Promise<void> {
  const devUrl = rendererUrl();
  if (devUrl) {
    // The dev server may still be coming up when Electron first loads
    // (ERR_CONNECTION_REFUSED). Retry briefly instead of rejecting the
    // whole whenReady chain and leaving a dead window.
    for (let attempt = 0; attempt < 15; attempt++) {
      try {
        await win.loadURL(devUrl);
        break;
      } catch (err) {
        if (attempt === 14) {
          log.error(`[main] could not load dev renderer at ${devUrl}:`, err);
        } else {
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      }
    }
    win.webContents.openDevTools({ mode: 'detach' });
    return;
  }
  await win.loadFile(RENDERER_HTML);
}

// ── Deep links (opt-in `nhreader://` registration) ────────────────────────

/** A cold-start deep link waiting for the first window's renderer. */
let pendingDeepLink: string | null = null;

function deepLinkFromArgv(argv: string[]): string | null {
  return argv.find((arg) => arg.toLowerCase().startsWith(`${DEEP_LINK_SCHEME}:`)) ?? null;
}

function deliverDeepLink(url: string): void {
  if (!parseDeepLink(url)) return;
  const wins = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed());
  if (wins.length === 0) {
    pendingDeepLink = url;
    return;
  }
  broadcastEvent(IpcEvent.deepLink, url);
  const [win] = wins;
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
}

/** Register/unregister the OS-level `nhreader://` handler (opt-in setting). */
function applyDeepLinkRegistration(enabled: boolean): void {
  try {
    if (enabled) app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME);
    else app.removeAsDefaultProtocolClient(DEEP_LINK_SCHEME);
  } catch (err) {
    log.error('[main] deep-link registration failed:', err);
  }
}

// ── lifecycle ─────────────────────────────────────────────────────────────

// A second launch focuses the existing window rather than opening another one.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  pendingDeepLink = deepLinkFromArgv(process.argv);

  // macOS delivers scheme links here (register before ready).
  app.on('open-url', (event, url) => {
    event.preventDefault();
    deliverDeepLink(url);
  });

  app.on('second-instance', (_event, argv) => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
    const link = deepLinkFromArgv(argv);
    if (link) deliverDeepLink(link);
  });

  app.whenReady().then(async () => {
    initAppLogger(app.isPackaged);
    const store = new LocalStore();
    // Load persisted state before serving requests, but never before painting —
    // the store starts from in-memory defaults so this is the only wait.
    await store.init();

    // Bounded quit flush (shared pattern): pending store writes settle
    // before exit, but background writers can never hang the quit — the
    // 3s deadline wins and the second app.quit() passes the guard.
    let quitFlushed = false;
    app.on('will-quit', (event) => {
      if (quitFlushed) return;
      event.preventDefault();
      quitFlushed = true;
      const deadline = new Promise((resolve) => setTimeout(resolve, 3000));
      void Promise.race([store.flushAll(), deadline]).finally(() => app.quit());
    });

    // Initial window background follows the persisted colour scheme
    // (the renderer re-resolves live on change; this only covers the
    // first paint before settings arrive).
    const scheme = store.getSettings().colorScheme;
    const resolvedScheme =
      scheme === 'system' ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : scheme;
    windowBackground = resolvedScheme === 'light' ? '#eef1f7' : '#090b12';

    // Log level from the mode-specific settings key (support can ask
    // users to enable debug logging and submit the log file), applied
    // live on change. The other mode's key is never read or written here.
    const effectiveLogLevel = (s: ReturnType<LocalStore['getSettings']>) =>
      app.isPackaged ? s.prodLogLevel : s.devLogLevel;
    applyLogLevel(effectiveLogLevel(store.getSettings()));
    const offLogSettings = store.onSettingsChanged((next) => {
      applyLogLevel(effectiveLogLevel(next));
    });
    app.on('will-quit', () => offLogSettings());

    // Composition root: every service is constructed here and wired through
    // its narrow interface. Nothing below reaches for a concrete sibling.
    const adShield = new AdShieldService({
      onUpdate: (stats) => broadcastEvent(IpcEvent.adshieldUpdated, stats),
    });
    adShieldRef = adShield;

    // Deep-link scheme registration is opt-in (persisted setting,
    // applied live like the boss key / AdShield toggle).
    applyDeepLinkRegistration(store.getSettings().registerDeepLinks);
    const offDeepLinkSettings = store.onSettingsChanged((next) => {
      applyDeepLinkRegistration(next.registerDeepLinks);
    });
    app.on('will-quit', () => offDeepLinkSettings());

    const auth = new AuthService({
      vaultFile: store.dirs.vaultFile,
      shield: adShield,
      appIcon: resolveAppIconPath(),
      onStateChanged: (state) => broadcastEvent(IpcEvent.authChanged, state),
    });

    const browserEngine = new BrowserAPIEngine({
      origin: 'https://nhentai.net',
      session: auth.getSession(),
      label: 'nh-browser-api',
    });
    app.on('will-quit', () => browserEngine.dispose());

    const client = new NhentaiClient(auth, {
      // Derived from the live app identity (name + package version) for
      // non-browser fallback paths; live requests execute inside
      // `BrowserAPIEngine` using Electron's genuine desktop Chromium UA.
      userAgent: `${app.getName().toLowerCase().replace(/\s+/g, '-')}/${app.getVersion()}`,
      transport: browserEngine,
      cache: new PersistentCache(store.dirs.cacheDir),
    });

    const feedEngine = new NhentaiFeedEngine(client, auth);

    const downloads = new DownloadService(
      auth,
      client,
      store,
      (progress) => broadcastEvent(IpcEvent.downloadProgress, progress)
    );

    // Restore the signed-in session from the vault in the background:
    // the (async) vault load must finish before the profile (and
    // therefore `isAuthenticated`) fetch, but neither blocks the
    // window — browsing works anonymously meanwhile, authChanged
    // broadcasts the restored state when it lands, and a failure
    // simply leaves the app signed out. (LZ startup pattern: only
    // the store load stays on the critical path to first paint.)
    void (async () => {
      await auth.init();
      if (auth.getAuthorizationHeader()) {
        const user = await client.getCurrentUser();
        if (user) {
          auth.setUserProfile(user);
          await client.getAccountBlacklistIds();
        }
      }
    })();

    registerIpcHandlers({ store, auth, client, feedEngine, browserEngine, downloads, adShield });

    // Serve offline pages/covers over `nh-local://`. Roots are re-read per
    // request so a download-dir change or a new download takes effect
    // without a restart; a renderer-supplied path outside them is refused.
    registerLocalProtocol({
      handle: (scheme, handler) => protocol.handle(scheme, handler),
      fetchFile: (fileUrl) => net.fetch(fileUrl),
      allowedRoots: () => [
        store.dirs.dataDir,
        store.getSettings().downloadDir,
        ...store.getLibrary().downloads.map((d) => d.outputPath),
      ],
    });

    // Boss key: the hotkey is caught in the main process (it must fire while
    // the app is unfocused). A press actually hides/shows the window(s) —
    // the renderer overlay alone still leaves the window visible in the
    // taskbar/preview. The event is also broadcast so the renderer's
    // BossScreen state stays in sync for when the window returns.
    const bossKey = new BossKeyService(
      {
        register: (accelerator, callback) => globalShortcut.register(accelerator, callback),
        unregister: (accelerator) => globalShortcut.unregister(accelerator),
      },
      () => {
        const wins = BrowserWindow.getAllWindows();
        const anyVisible = wins.some((w) => w.isVisible() && !w.isMinimized());
        for (const w of wins) {
          if (anyVisible) w.hide();
          else w.show();
        }
        if (!anyVisible) wins[0]?.focus();
        broadcastEvent(IpcEvent.bossKey, undefined);
      }
    );
    bossKey.apply(store.getSettings().bossKey);
    const offBossSettings = store.onSettingsChanged((next) => {
      bossKey.apply(next.bossKey);
    });
    app.on('will-quit', () => {
      offBossSettings();
      bossKey.dispose();
    });

    // AdShield on/off is a persisted setting, applied here (like the boss
    // key): startup value first, then every settings change live.
    adShield.setEnabled(store.getSettings().adshieldEnabled);
    const offAdShieldSettings = store.onSettingsChanged((next) => {
      adShield.setEnabled(next.adshieldEnabled);
    });
    app.on('will-quit', () => offAdShieldSettings());

    // Request policy covers both the UI session and the authenticated fetch
    // session — the auth window is covered via the `shield` option above.
    adShield.attachToSession(session.defaultSession);
    adShield.attachToSession(auth.getSession());

    // Deny every web permission on the auth session, and deny everything
    // except fullscreen on the default session (the Reader uses fullscreen).
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) =>
      callback(permission === 'fullscreen' && !webContents.isDestroyed())
    );
    session.defaultSession.setPermissionCheckHandler((_webContents, permission) =>
      permission === 'fullscreen'
    );
    auth.getSession().setPermissionRequestHandler((_webContents, _permission, callback) =>
      callback(false)
    );
    auth.getSession().setPermissionCheckHandler(() => false);

    const win = createWindow();
    if (pendingDeepLink) {
      // Flush a cold-start deep link once the renderer has loaded and
      // subscribed (its bundle executes before did-finish-load).
      win.webContents.once('did-finish-load', () => {
        const url = pendingDeepLink;
        pendingDeepLink = null;
        if (url) broadcastEvent(IpcEvent.deepLink, url);
      });
    }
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

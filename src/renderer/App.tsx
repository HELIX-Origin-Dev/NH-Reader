import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ArrowLeft, Compass, Download, LayoutGrid, Library, Settings } from 'lucide-react';
import styles from './App.module.scss';
import type { AppInfo, AppSettings, AppUpdateInfo, DownloadProgress, LibraryState } from '@shared/types';
import { isSupportedLocale } from '@shared/types';
import { navSectionFor, routeToHash, surfaceKey } from './app/route';
import { useIsMobile } from './app/useIsMobile';
import { createScrollMemory, shouldSaveScroll, type ScrollMemory } from './app/scrollMemory';
import { goBack, navigate, onRouteChange, useCanGoBack, useRoute } from './app/useRoute';
import { pollSelfTestMarker } from './app/selftest';
import { useSignedIn } from './app/useSignedIn';
import { matchKeybind, startGamepadWatcher } from './app/keybinds';
import { I18nProvider, useI18n } from './i18n/I18nProvider';
import { BossScreen } from './components/BossScreen';
import { BackButton } from './components/BackButton';
import { DownloadQueuePage } from './pages/DownloadQueuePage';
import { PinLock } from './components/PinLock';
import { ErrorBoundary } from './components/ErrorBoundary';
import { BrowsePage } from './pages/BrowsePage';
import { DashboardPage } from './pages/DashboardPage';
import { DiscoverPage } from './pages/DiscoverPage';
import { GalleryPage } from './pages/GalleryPage';
import { LibraryPage } from './pages/LibraryPage';
import { DownloadsPage } from './pages/DownloadsPage';
import { ReaderPage } from './pages/ReaderPage';
import { SettingsPage } from './pages/SettingsPage';
import { syncAccount } from './app/accountSync';

/**
 * Application shell.
 *
 * Layout (org-standard shell, ELECTRON-STANDARDS.md §6): a minimal
 * top bar (brand, back, custom window controls) — search, account,
 * and feature toggles live on their
 * owning pages, never as titlebar furniture; the routed content;
 * and the full-width bottom bar with the primary destinations and
 * count badges. The reader route is full-bleed — no top bar, no dock.
 *
 * Scroll positions are remembered per route hash and restored on return
 * (Back from a gallery lands back at the exact list spot). Feature
 * surfaces live in `pages/`; this file stays about layout and shell
 * state (library/download badges for the chrome).
 */
export default function App() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [bridgeUnavailable, setBridgeUnavailable] = useState(false);

  // Gamepad watcher (engine): pad presses dispatch as app:keybind
  // events scoped by focus/route — ghost field > reader > global.
  // While a Settings capture is running, pad input belongs to the
  // capture (window flag), never to app actions.
  useEffect(() => {
    return startGamepadWatcher({
      getScopes: () => {
        const scopes: Array<'ghost' | 'reader' | 'global'> = [];
        const attr = document.activeElement?.getAttribute?.('data-keybind-scope');
        if (attr === 'ghost' || attr === 'reader' || attr === 'global') scopes.push(attr);
        if (window.location.hash.startsWith('#/read/') && !scopes.includes('reader')) {
          scopes.push('reader');
        }
        if (!scopes.includes('global')) scopes.push('global');
        return scopes;
      },
      onBinding: (id, scope) => {
        window.dispatchEvent(new CustomEvent('app:keybind', { detail: { id, scope } }));
      },
    });
  }, []);

  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) {
      // Preload failed or we are running in a plain browser during UI work.
      setBridgeUnavailable(true);
      return;
    }

    let cancelled = false;

    void desktop.app.getInfo().then((value) => {
      if (!cancelled) setInfo(value);
    });
    void desktop.settings.get().then((value) => {
      if (!cancelled) setSettings(value);
    });

    // Any settings write anywhere (pages, profiles, chips) refreshes state
    // here — the contract's settingsChanged event exists for exactly this.
    const offSettings = desktop.on.settingsChanged((value) => setSettings(value));

    // Tray "Sync account now": run the same explicit two-way sync the
    // Settings button runs (fresh settings read, then persist merged
    // filters). Failures are silent here — signed-out is menu-disabled.
    const offSync = desktop.on.syncNowRequested(() => {
      void desktop.settings
        .get()
        .then(async (current) => {
          const result = await syncAccount(desktop, current.filters);
          setSettings(await desktop.settings.update({ filters: result.filters }));
        })
        .catch(() => {});
    });

    return () => {
      cancelled = true;
      offSettings();
      offSync();
    };
  }, []);

  const handleQuit = useCallback(() => {
    void window.desktop?.app.quit();
  }, []);

  // `settings.locale` is validated on the way out of the store; re-check
  // anyway since it crosses a process boundary before landing here.
  const locale = isSupportedLocale(settings?.locale) ? settings.locale : 'en';

  return (
    <I18nProvider locale={locale}>
      <Shell
        info={info}
        settings={settings}
        bridgeUnavailable={bridgeUnavailable}
        onSettings={setSettings}
        onQuit={handleQuit}
      />
    </I18nProvider>
  );
}

function Shell({
  info,
  settings,
  bridgeUnavailable,
  onSettings,
  onQuit,
}: {
  info: AppInfo | null;
  settings: AppSettings | null;
  bridgeUnavailable: boolean;
  onSettings: (next: AppSettings) => void;
  onQuit: () => void;
}) {
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const route = useRoute();
  const signedIn = useSignedIn();

  // Fullscreen (reader-driven): the reader is full-bleed ONLY in
  // fullscreen — normally it renders inside the standard shell so the
  // bottom bar (back / dock / pagination slot) stays available, with
  // the reader's own custom controls reserved for fullscreen.
  const [isFullscreen, setIsFullscreen] = useState(
    () => typeof document !== 'undefined' && Boolean(document.fullscreenElement)
  );
  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // Signed-out click redirect (user direction 2026-12-20): ANY click
  // outside the Settings page bounces to the login section (Settings →
  // Account) instead of acting; once signed in, clicks work normally
  // and this never fires. Exceptions: the Settings dock item itself
  // and the window controls (minimize/maximize/close-to-tray must stay
  // reachable). While auth state is still loading (null), clicks pass.
  const handleSignedOutClickCapture = (event: React.MouseEvent) => {
    if (signedIn !== false || route.name === 'settings') return;
    const target = event.target as HTMLElement;
    if (target.closest('[data-testid="dock-settings"]')) return;
    if (target.closest('[data-testid="window-controls"]')) return;
    event.preventDefault();
    event.stopPropagation();
    navigate({ name: 'settings' });
  };
  const activeNav = navSectionFor(route);
  const currentHash = routeToHash(route);

  // ── Colour scheme (dark/light/system → data-theme on <html>) ─────────
  const colorScheme = settings?.colorScheme ?? 'system';
  useEffect(() => {
    // System resolution prefers Tauri's window theme (portal-backed
    // on Linux via tao) over the webview media query: WebKitGTK's
    // prefers-color-scheme heuristic (theme name ending in "-dark")
    // does not follow KDE color schemes reliably.
    let cancelled = false;
    let unlistenTheme: (() => void) | null = null;
    let unlistenFocus: (() => void) | null = null;
    const apply = (resolved: 'light' | 'dark') => {
      document.documentElement.dataset.theme = resolved;
    };
    const applySystem = async () => {
      let resolved: 'light' | 'dark' | null = null;
      try {
        const sys = await invoke<{ theme?: string | null } | null>('system_colors', { light: false });
        if (sys?.theme === 'light' || sys?.theme === 'dark') resolved = sys.theme;
      } catch {
        // fall through to window theme
      }
      if (!resolved) {
        try {
          const t = await getCurrentWindow().theme();
          if (t === 'light' || t === 'dark') resolved = t;
        } catch {
          // fall through to the media query
        }
      }
      if (!resolved) {
        resolved = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
      }
      if (!cancelled) apply(resolved);
    };
    if (colorScheme !== 'system') {
      apply(colorScheme);
      return;
    }
    void applySystem();
    const query = window.matchMedia('(prefers-color-scheme: light)');
    const onMedia = () => {
      void applySystem();
    };
    query.addEventListener('change', onMedia);
    void getCurrentWindow()
      .onThemeChanged(() => {
        void applySystem();
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlistenTheme = fn;
      })
      .catch(() => undefined);
    void getCurrentWindow()
      .onFocusChanged(({ payload: focused }) => {
        if (focused) void applySystem();
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlistenFocus = fn;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      query.removeEventListener('change', onMedia);
      unlistenTheme?.();
      unlistenFocus?.();
    };
  }, [colorScheme]);

  // ── Launch PIN lock ───────────────────────────────────────────────────
  // Armed by the PIN state as first loaded this session, so setting a PIN
  // in Settings does not lock the user out mid-session.
  const [unlocked, setUnlocked] = useState(false);
  const [pinArmedAtLaunch, setPinArmedAtLaunch] = useState<boolean | null>(null);
  useEffect(() => {
    if (pinArmedAtLaunch === null && settings) setPinArmedAtLaunch(settings.pinEnabled);
  }, [settings, pinArmedAtLaunch]);
  const locked = Boolean(settings?.pinEnabled && pinArmedAtLaunch && !unlocked);

  // ── App update state (Tauri updater check, opt-in install) ───────────
  const [appUpdate, setAppUpdate] = useState<AppUpdateInfo | null>(null);
  const [updateInstallPct, setUpdateInstallPct] = useState<number | null>(null);
  const appUpdateCheckedRef = useRef(false);
  useEffect(() => {
    if (!settings || appUpdateCheckedRef.current) return;
    appUpdateCheckedRef.current = true;
    const desktop = window.desktop;
    if (!desktop) return;
    void desktop.app
      .checkForUpdate()
      .then(async (info) => {
        if (!info) return;
        if (localStorage.getItem('nh.update.dismissed') === info.version) return;
        setAppUpdate(info);
        if (settings.notificationsEnabled) {
          await desktop.app.notifyUpdate(info.version);
        }
      })
      .catch(() => undefined);
  }, [settings]);

  // ── Shell badge state (library / active downloads) ───────────────────
  const [library, setLibrary] = useState<LibraryState | null>(null);
  const [activeDownloadsCount, setActiveDownloadsCount] = useState(0);

  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    let cancelled = false;
    const isActiveStatus = (status: DownloadProgress['status']) =>
      status === 'queued' || status === 'downloading' || status === 'retrying' || status === 'packing';
    const progressMap = new Map<number, DownloadProgress['status']>();
    const syncActiveCount = () => {
      let count = 0;
      for (const status of progressMap.values()) {
        if (isActiveStatus(status)) count++;
      }
      setActiveDownloadsCount(count);
    };

    void desktop.library.get().then((state) => {
      if (!cancelled) setLibrary(state);
    });
    void desktop.downloads.getActive().then((list) => {
      if (cancelled) return;
      progressMap.clear();
      for (const item of list) progressMap.set(item.galleryId, item.status);
      syncActiveCount();
    });

    const offLibrary = desktop.on.libraryChanged(setLibrary);
    const offDownload = desktop.on.downloadProgress((progress) => {
      progressMap.set(progress.galleryId, progress.status);
      syncActiveCount();
    });

    return () => {
      cancelled = true;
      offLibrary();
      offDownload();
    };
  }, []);

  // ── History stack (owned by useRoute — deterministic pop, never loops) ─
  const canGoBack = useCanGoBack();

  // ── Global keybinds (engine scope 'global') ─────────────────────────
  // Dock navigation + back. Skipped while the PIN lock is up, inside
  // the reader (reader scope owns the keyboard there), and for plain
  // (unmodified) chords while typing in a form field.
  useEffect(() => {
    if (locked || route.name === 'reader') return;
    const runGlobal = (action: string) => {
      switch (action) {
        case 'global.navDashboard':
          navigate({ name: 'dashboard' });
          break;
        case 'global.navDiscover':
          navigate({ name: 'discover' });
          break;
        case 'global.navLibrary':
          navigate({ name: 'library' });
          break;
        case 'global.navDownloads':
          navigate({ name: 'downloads' });
          break;
        case 'global.navSettings':
          navigate({ name: 'settings' });
          break;
        case 'global.back':
          if (canGoBack) goBack();
          break;
        default:
          break;
      }
    };
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      const typing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLSelectElement ||
        target instanceof HTMLTextAreaElement;
      if (typing && !event.ctrlKey && !event.altKey && !event.metaKey) return;
      const action = matchKeybind(event, 'global');
      if (!action) return;
      event.preventDefault();
      runGlobal(action);
    };
    const onPad = (e: Event) => {
      const detail = (e as CustomEvent<{ id: string; scope: string }>).detail;
      if (detail?.scope === 'global') runGlobal(detail.id);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('app:keybind', onPad);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('app:keybind', onPad);
    };
  }, [settings, route.name, locked, canGoBack]);

  // ── Scroll restoration (per route hash, content region only) ─────────
  const contentRef = useRef<HTMLElement | null>(null);
  const scrollMemoryRef = useRef<ScrollMemory | null>(null);
  if (!scrollMemoryRef.current) scrollMemoryRef.current = createScrollMemory();
  const scrollMemory = scrollMemoryRef.current;
  const currentHashRef = useRef(currentHash);
  currentHashRef.current = currentHash;

  // Save synchronously before route transitions — at dispatch time the
  // outgoing page is still mounted and its scrollTop unclamped. Saving
  // in the route-change *effect* is too late: the browser clamps scrollTop
  // to the new (shorter) page height before effects run.
  const restoringHashRef = useRef<string | null>(null);
  useEffect(() => {
    return onRouteChange((outgoing, incoming) => {
      if (outgoing !== incoming && contentRef.current) {
        scrollMemory.save(outgoing, contentRef.current.scrollTop);
      }
    });
  }, [scrollMemory]);

  // Continuous save (freshness for programmatic/non-navigation scrolls),
  // guarded by shouldSaveScroll: never save for a hash that no longer
  // matches location.hash (post-navigation clamp events), and never
  // while a restore for that hash is pending. See app/scrollMemory.ts.
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const save = () => {
      const key = currentHashRef.current;
      if (
        shouldSaveScroll({
          key,
          locationHash: window.location.hash,
          restoringHash: restoringHashRef.current,
        })
      ) {
        scrollMemory.save(key, el.scrollTop);
      }
    };
    el.addEventListener('scroll', save, { passive: true });
    return () => el.removeEventListener('scroll', save);
  }, [scrollMemory]);

  // Dev diagnostic handle (tree-shaken out of production builds).
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    (window as unknown as { __nhScrollMemory?: ScrollMemory }).__nhScrollMemory = scrollMemory;
  }, [scrollMemory]);

  // DEV self-test polling: an agent-written marker file in the
  // app-data dir triggers the in-app programmatic test run (see
  // app/selftest.ts). No external driving of the webview.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    let cancelled = false;
    const tick = () => {
      if (!cancelled) void pollSelfTestMarker();
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (route.name === 'reader') return;
    const target = scrollMemory.targetFor(currentHash);
    const el = contentRef.current;
    if (target <= 0) {
      el?.scrollTo({ top: 0 });
      return;
    }
    // Content often mounts async (loading, then grid), so a one-shot
    // scrollTo right after navigation clamps against the short loading
    // height and lands at 0. Keep re-applying until the content has grown
    // enough to hold the position (bounded), unless the user scrolls
    // manually or navigates away first. While pending, the native save
    // listener above is suppressed for this hash (see restoringHashRef).
    restoringHashRef.current = currentHash;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => {
      cancelled = true;
    };
    el?.addEventListener('wheel', cancel, { passive: true });
    el?.addEventListener('touchmove', cancel, { passive: true });
    const deadline = Date.now() + 15_000;
    const tick = () => {
      if (cancelled || currentHashRef.current !== currentHash) return;
      const main = contentRef.current;
      if (!main) return;
      main.scrollTo({ top: target });
      if (Math.abs(main.scrollTop - target) <= 2 || Date.now() > deadline) {
        restoringHashRef.current = null;
        return;
      }
      timer = setTimeout(tick, 200);
    };
    timer = setTimeout(tick, 50);
    return () => {
      cancelled = true;
      restoringHashRef.current = null;
      if (timer) clearTimeout(timer);
      el?.removeEventListener('wheel', cancel);
      el?.removeEventListener('touchmove', cancel);
    };
  }, [currentHash, route.name]);

  if (locked) {
    return <PinLock onUnlocked={() => setUnlocked(true)} />;
  }

  const pages = (
    <>
      {route.name === 'dashboard' ? <DashboardPage settings={settings} /> : null}
      {route.name === 'discover' ? <DiscoverPage settings={settings} /> : null}
      {route.name === 'library' ? <LibraryPage settings={settings} tab={route.tab} /> : null}
      {route.name === 'downloads' ? <DownloadsPage onOpenQueue={() => navigate({ name: 'queue' })} /> : null}
      {route.name === 'queue' ? <DownloadQueuePage settings={settings} onSettings={onSettings} /> : null}
      {route.name === 'browse' ? <BrowsePage view={route.view} settings={settings} /> : null}
      {route.name === 'gallery' ? <GalleryPage galleryId={route.galleryId} settings={settings} /> : null}
      {route.name === 'reader' ? (
        <ReaderPage galleryId={route.galleryId} page={route.page} offline={route.offline} settings={settings} />
      ) : null}
      {route.name === 'settings' ? (
        <SettingsPage
          info={info}
          settings={settings}
          onSettings={onSettings}
          onQuit={onQuit}
        />
      ) : null}
    </>
  );

  const content = bridgeUnavailable ? (
    <section className={styles.notice}>
      <h1>{t('bridge.heading')}</h1>
      <p>{t('bridge.body')}</p>
    </section>
  ) : (
    <ErrorBoundary
      key={surfaceKey(route)}
      title={t('uiError.title')}
      body={t('uiError.body')}
      reloadLabel={t('uiError.reload')}
    >
      <BossScreen />
      {pages}
    </ErrorBoundary>
  );

  // Reader is full-bleed ONLY in fullscreen: no top bar, no dock — the
  // page image has the whole window (the reader's own HUD + custom
  // pagination carry exit/mode/fit/page controls). Windowed, the
  // reader renders in the standard shell below (bottom-bar pagination).
  if (route.name === 'reader' && isFullscreen) {
    return (
      <div className={styles.shell}>
        <main ref={contentRef} className={`${styles.content} ${styles.contentReader}`}>
          {content}
        </main>
      </div>
    );
  }

  const dockItems: Array<{
    key: string;
    icon: ReactNode;
    label: string;
    badge?: number;
    active: boolean;
    onClick: () => void;
  }> = isMobile
    ? [
        {
          key: 'dashboard',
          icon: <LayoutGrid size={20} aria-hidden="true" />,
          label: t('nav.dashboard'),
          active: activeNav === 'dashboard',
          onClick: () => navigate({ name: 'dashboard' }),
        },
        {
          key: 'discover',
          icon: <Compass size={20} aria-hidden="true" />,
          label: t('nav.discover'),
          active: activeNav === 'discover',
          onClick: () => navigate({ name: 'discover' }),
        },
        {
          key: 'library',
          icon: <Library size={20} aria-hidden="true" />,
          label: t('library.title'),
          badge: (library?.localFavorites.length ?? 0) + (library?.downloads.length ?? 0),
          active: route.name === 'library',
          onClick: () => navigate({ name: 'library' }),
        },
        {
          key: 'downloads',
          icon: <Download size={20} aria-hidden="true" />,
          label: t('library.tab.downloads'),
          badge: activeDownloadsCount > 0 ? activeDownloadsCount : undefined,
          active: activeNav === 'downloads',
          onClick: () => navigate({ name: 'downloads' }),
        },
        {
          key: 'settings',
          icon: <Settings size={20} aria-hidden="true" />,
          label: t('nav.settings'),
          active: activeNav === 'settings',
          onClick: () => navigate({ name: 'settings' }),
        },
      ]
    : [
        {
          key: 'dashboard',
          icon: <LayoutGrid size={20} aria-hidden="true" />,
          label: t('nav.dashboard'),
          active: activeNav === 'dashboard',
          onClick: () => navigate({ name: 'dashboard' }),
        },
        {
          key: 'discover',
          icon: <Compass size={20} aria-hidden="true" />,
          label: t('nav.discover'),
          active: activeNav === 'discover',
          onClick: () => navigate({ name: 'discover' }),
        },
        {
          // Library: favourites, account favourites, history, collections.
          // Downloads graduated to its own destination (next item).
          key: 'library',
          icon: <Library size={20} aria-hidden="true" />,
          label: t('library.title'),
          badge: (library?.localFavorites.length ?? 0) + (library?.downloads.length ?? 0),
          active: route.name === 'library',
          onClick: () => navigate({ name: 'library' }),
        },
        {
          key: 'downloads',
          icon: <Download size={20} aria-hidden="true" />,
          label: t('library.tab.downloads'),
          active: activeNav === 'downloads',
          onClick: () => navigate({ name: 'downloads' }),
        },
        {
          key: 'settings',
          icon: <Settings size={20} aria-hidden="true" />,
          label: t('nav.settings'),
          active: activeNav === 'settings',
          onClick: () => navigate({ name: 'settings' }),
        },
      ];

  // Merged Discover surface (home + browse sub-views) carries its sub-tabs
  // on every viewport — the five-pane dock has no separate Browse/Search items.
  // No Popular tab: popular lives on the Dashboard hero + Discover rail
  // (the browse/popular route remains for their View All links).
  const showDiscoverSubnav = route.name === 'discover' || route.name === 'browse';
  // No in-window title bar on desktop: the OS frame (native decorations)
  // owns title + window controls. The app bar (brand + back) renders only
  // on mobile, where there is no OS window chrome.
  const showAppBar = info?.platform === 'android' || info?.platform === 'ios';
  return (
    <div className={styles.shell} onClickCapture={handleSignedOutClickCapture}>
      {showAppBar ? (
      <header className={styles.topbar}>
        <div className={styles.topLeft}>
          <button
            type="button"
            className={styles.brand}
            title={t('nav.dashboard')}
            onClick={() => navigate({ name: 'dashboard' })}
          >
            <img className={styles.brandMark} src="favicon-32x32.png" alt="" aria-hidden="true" />
            <span className={styles.brandName}>{info?.name ?? 'NH Reader'}</span>
          </button>
          <button
            type="button"
            className={styles.chromeButton}
            aria-label={t('topbar.back')}
            title={t('topbar.back')}
            disabled={!canGoBack}
            onClick={goBack}
          >
            <ArrowLeft size={16} aria-hidden="true" />
          </button>
        </div>

      </header>
      ) : null}

      {appUpdate ? (
        <section className={styles.updateBanner} role="status">
          <span>{t('update.available', { version: appUpdate.version })}</span>
          <button
            type="button"
            className={styles.chromeButton}
            disabled={updateInstallPct !== null}
            onClick={() => {
              setUpdateInstallPct(0);
              void window.desktop?.app
                .installUpdate((pct) => setUpdateInstallPct(pct))
                .then((ok) => {
                  if (!ok) setUpdateInstallPct(null);
                });
            }}
          >
            {updateInstallPct === null
              ? t('update.install')
              : t('update.installing', { percent: updateInstallPct })}
          </button>
          <button
            type="button"
            className={styles.chromeButton}
            aria-label={t('update.dismiss')}
            title={t('update.dismiss')}
            onClick={() => {
              localStorage.setItem('nh.update.dismissed', appUpdate.version);
              setAppUpdate(null);
            }}
          >
            ✕
          </button>
        </section>
      ) : null}

      {/* Back navigation is per-page now (components/BackButton.tsx in
          each page's own header layout); mobile keeps the app-bar one. */}
      {showDiscoverSubnav ? (
        <div className={styles.mobileSubnav} role="tablist" aria-label={t('nav.discover')}>
          <button
            type="button"
            role="tab"
            aria-selected={route.name === 'discover'}
            className={`${styles.mobileSubnavBtn} ${route.name === 'discover' ? styles.mobileSubnavBtnActive : ''}`}
            onClick={() => navigate({ name: 'discover' })}
          >
            {t('nav.discover')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={route.name === 'browse' && route.view.kind === 'latest'}
            className={`${styles.mobileSubnavBtn} ${route.name === 'browse' && route.view.kind === 'latest' ? styles.mobileSubnavBtnActive : ''}`}
            onClick={() => navigate({ name: 'browse', view: { kind: 'latest', page: 1 } })}
          >
            {t('browse.sortDate')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={route.name === 'browse' && route.view.kind === 'search'}
            className={`${styles.mobileSubnavBtn} ${route.name === 'browse' && route.view.kind === 'search' ? styles.mobileSubnavBtnActive : ''}`}
            onClick={() => navigate({ name: 'browse', view: { kind: 'search', query: '', sort: 'date', page: 1 } })}
          >
            {t('nav.search')}
          </button>
        </div>
      ) : null}

      <main
        ref={contentRef}
        className={route.name === 'reader' ? `${styles.content} ${styles.contentReader}` : styles.content}
      >
        {content}
      </main>

      {/* Bottom bar: back button left, dock nav centered, pagination
          (browse / library / reader when windowed) portaled into the
          right slot — one flush row. */}
      <div className={styles.footerBar}>
        {!isMobile ? (
          <div className={styles.dockBack}>
            <BackButton />
          </div>
        ) : null}
        <nav className={isMobile ? `${styles.dock} ${styles.mobileDock}` : styles.dock} aria-label={t('nav.dashboard')}>
          {dockItems.map((item) => (
            <button
              key={item.key}
              type="button"
              data-testid={`dock-${item.key}`}
              className={`${isMobile ? styles.mobileDockItem : styles.dockItem} ${item.active ? styles.dockItemActive : ''}`}
              aria-current={item.active ? 'page' : undefined}
              aria-label={item.label}
              title={item.label}
              onClick={item.onClick}
            >
              <span className={styles.dockIcon} aria-hidden="true">{item.icon}</span>
              {isMobile ? <span className={styles.mobileDockLabel}>{item.label}</span> : null}
              {item.badge ? <span className={styles.dockBadge}>{item.badge}</span> : null}
            </button>
          ))}
        </nav>
        <div id="pagination-slot" className={styles.paginationSlot} />
      </div>
    </div>
  );
}

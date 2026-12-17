import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowLeft, Ban, Compass, Download, LayoutGrid, Library, Search, Settings, Shield } from 'lucide-react';
import { effectiveBlacklistIds } from '@shared/filterEngine';
import styles from './App.module.scss';
import type {
  AdShieldStats,
  AppInfo,
  AppSettings,
  AuthState,
  DownloadProgress,
  LibraryState,
} from '@shared/types';
import { isSupportedLocale } from '@shared/types';
import { parseDeepLink } from '@shared/deepLink';
import { navSectionFor, routeToHash, surfaceKey } from './app/route';
import { windowControlLayout } from './app/windowControls';
import { createScrollMemory, shouldSaveScroll, type ScrollMemory } from './app/scrollMemory';
import { WindowControls } from './components/WindowControls';
import { navigate, useRoute } from './app/useRoute';
import { I18nProvider, useI18n } from './i18n/I18nProvider';
import { BossScreen } from './components/BossScreen';
import { DownloadQueueDrawer } from './components/DownloadQueueDrawer';
import { PinLock } from './components/PinLock';
import { ErrorBoundary } from './components/ErrorBoundary';
import { BrowsePage } from './pages/BrowsePage';
import { DashboardPage } from './pages/DashboardPage';
import { DiscoverPage } from './pages/DiscoverPage';
import { GalleryPage } from './pages/GalleryPage';
import { LibraryPage } from './pages/LibraryPage';
import { ReaderPage } from './pages/ReaderPage';
import { SettingsPage } from './pages/SettingsPage';

/**
 * Application shell.
 *
 * Layout (org-standard shell, ELECTRON-STANDARDS.md §6): a top bar
 * carrying brand, back, global search, status pills (Cloudflare, SFW
 * blur, download queue, AdShield, account) and the custom window
 * controls; the routed content; and the full-width bottom bar with
 * the primary destinations and count badges. The reader route is
 * full-bleed — no top bar, no dock.
 *
 * Scroll positions are remembered per route hash and restored on return
 * (Back from a gallery lands back at the exact list spot). Feature
 * surfaces live in `pages/`; this file stays about layout and shell
 * state (library/auth/adshield/download badges for the chrome).
 */
export default function App() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [bridgeUnavailable, setBridgeUnavailable] = useState(false);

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

    return () => {
      cancelled = true;
      offSettings();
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

const ACTIVE_DOWNLOAD_STATUSES = new Set(['queued', 'downloading', 'retrying', 'packing']);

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
  const route = useRoute();
  const activeNav = navSectionFor(route);
  const currentHash = routeToHash(route);

  // ── Colour scheme (dark/light/system → data-theme on <html>) ─────────
  const colorScheme = settings?.colorScheme ?? 'dark';
  useEffect(() => {
    const apply = () => {
      const resolved =
        colorScheme === 'system'
          ? window.matchMedia('(prefers-color-scheme: light)').matches
            ? 'light'
            : 'dark'
          : colorScheme;
      document.documentElement.dataset.theme = resolved;
    };
    apply();
    if (colorScheme !== 'system') return;
    const query = window.matchMedia('(prefers-color-scheme: light)');
    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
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

  // ── Shell badge state (library / auth / adshield / queue) ────────────
  const [library, setLibrary] = useState<LibraryState | null>(null);
  const [auth, setAuth] = useState<AuthState | null>(null);
  const [adshield, setAdshield] = useState<AdShieldStats | null>(null);
  const [downloads, setDownloads] = useState<Record<number, DownloadProgress>>({});
  const [queueOpen, setQueueOpen] = useState(false);

  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    let cancelled = false;

    void desktop.library.get().then((state) => {
      if (!cancelled) setLibrary(state);
    });
    void desktop.auth.getState().then((state) => {
      if (!cancelled) setAuth(state);
    });
    void desktop.adshield.getStats().then((stats) => {
      if (!cancelled) setAdshield(stats);
    });
    void desktop.downloads.getActive().then((list) => {
      if (!cancelled) {
        const map: Record<number, DownloadProgress> = {};
        for (const item of list) map[item.galleryId] = item;
        setDownloads(map);
      }
    });

    const offLibrary = desktop.on.libraryChanged(setLibrary);
    const offAuth = desktop.on.authChanged(setAuth);
    const offAdshield = desktop.on.adshieldUpdated(setAdshield);
    const offProgress = desktop.on.downloadProgress((progress) => {
      setDownloads((prev) => ({ ...prev, [progress.galleryId]: progress }));
    });
    const offCf = desktop.on.cloudflareRequired(() => {
      setAuth((prev) => (prev ? { ...prev, cloudflareRequired: true } : prev));
    });

    return () => {
      cancelled = true;
      offLibrary();
      offAuth();
      offAdshield();
      offProgress();
      offCf();
    };
  }, []);

  // ── History stack (drives the Back button's enabled state) ───────────
  const historyStackRef = useRef<string[]>([window.location.hash || '#/dashboard']);
  const [canGoBack, setCanGoBack] = useState(false);
  useEffect(() => {
    const stack = historyStackRef.current;
    if (stack[stack.length - 1] !== currentHash) {
      if (stack[stack.length - 2] === currentHash) {
        stack.pop();
      } else {
        stack.push(currentHash);
        if (stack.length > 50) stack.splice(0, stack.length - 50);
      }
    }
    setCanGoBack(stack.length > 1);
  }, [currentHash]);

  const goBack = useCallback(() => {
    window.history.back();
  }, []);

  // ── Scroll restoration (per route hash, content region only) ─────────
  const contentRef = useRef<HTMLElement | null>(null);
  const scrollMemoryRef = useRef<ScrollMemory | null>(null);
  if (!scrollMemoryRef.current) scrollMemoryRef.current = createScrollMemory();
  const scrollMemory = scrollMemoryRef.current;
  const prevHashRef = useRef(currentHash);
  const currentHashRef = useRef(currentHash);
  currentHashRef.current = currentHash;

  // Save on `hashchange` — at dispatch time the outgoing page is still
  // mounted and its scrollTop unclamped. Saving in the route-change
  // *effect* is too late: the browser clamps scrollTop to the new
  // (shorter) page height before effects run, and the resulting scroll
  // event would overwrite the saved position with the clamped 0.
  const restoringHashRef = useRef<string | null>(null);
  useEffect(() => {
    const onHashChange = () => {
      const outgoing = prevHashRef.current;
      const incoming = window.location.hash;
      if (outgoing !== incoming && contentRef.current) {
        scrollMemory.save(outgoing, contentRef.current.scrollTop);
      }
      prevHashRef.current = incoming;
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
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

  useEffect(() => {
    prevHashRef.current = currentHash;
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
      if (cancelled || prevHashRef.current !== currentHash) return;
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

  // ── Global search + deep links ────────────────────────────────────────
  const [searchInput, setSearchInput] = useState('');

  const navigateForDeepLink = useCallback((url: string) => {
    const target = parseDeepLink(url);
    if (!target) return;
    if (target.kind === 'gallery') {
      navigate({ name: 'gallery', galleryId: target.galleryId });
      return;
    }
    if (target.kind === 'search') {
      navigate({ name: 'browse', view: { kind: 'search', query: target.query, sort: 'date', page: 1 } });
      return;
    }
    // Tag slug: numeric slugs are ids already; otherwise resolve the
    // slug through the cached autocomplete and fall back to search.
    if (/^\d+$/.test(target.slug)) {
      navigate({ name: 'browse', view: { kind: 'tag', tagId: Number(target.slug), sort: 'date', page: 1 } });
      return;
    }
    const desktop = window.desktop;
    if (!desktop) return;
    void desktop.api
      .autocompleteTags(target.slug, 'tag', 10)
      .then((tags) => {
        const hit = tags.find((tag) => tag.slug === target.slug) ?? tags[0];
        if (hit) {
          navigate({ name: 'browse', view: { kind: 'tag', tagId: hit.id, sort: 'date', page: 1 } });
        } else {
          navigate({ name: 'browse', view: { kind: 'search', query: target.slug, sort: 'date', page: 1 } });
        }
      })
      .catch(() =>
        navigate({ name: 'browse', view: { kind: 'search', query: target.slug, sort: 'date', page: 1 } })
      );
  }, []);

  // OS deep links (nhreader://, opt-in registration in Settings).
  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    return desktop.on.deepLink((url) => navigateForDeepLink(url));
  }, [navigateForDeepLink]);

  const handleSearch = (event: FormEvent) => {
    event.preventDefault();
    const raw = searchInput.trim();
    if (!raw) return;
    // Pasted nhentai.net / nhreader:// URLs open their target directly.
    if (parseDeepLink(raw)) {
      navigateForDeepLink(raw);
      return;
    }
    const codeMatch = raw.match(/^#?(\d{3,7})$/);
    if (codeMatch) {
      navigate({ name: 'gallery', galleryId: Number(codeMatch[1]) });
      return;
    }
    navigate({ name: 'browse', view: { kind: 'search', query: raw, sort: 'date', page: 1 } });
  };

  if (locked) {
    return <PinLock onUnlocked={() => setUnlocked(true)} />;
  }

  const queueJobs = Object.values(downloads);
  const activeQueueCount = queueJobs.filter((j) => ACTIVE_DOWNLOAD_STATUSES.has(j.status)).length;
  const queueLabel = t('topbar.queue', { count: activeQueueCount > 0 ? activeQueueCount : queueJobs.length });
  // Effective blacklist size for the title-bar pill (replaces the old
  // hidden-by-filters banners, which cluttered the feeds).
  const blacklistCount = settings
    ? effectiveBlacklistIds(settings.filters, auth?.accountBlacklistIds ?? []).length
    : 0;

  const pages = (
    <>
      {route.name === 'dashboard' ? <DashboardPage settings={settings} /> : null}
      {route.name === 'discover' ? <DiscoverPage settings={settings} /> : null}
      {route.name === 'library' ? <LibraryPage settings={settings} tab={route.tab} /> : null}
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
          openFiltersWindow={route.openFilters === true}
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

  // Reader is full-bleed: no top bar, no dock — the page image has the
  // whole window (the reader's own HUD carries exit/mode/fit controls).
  if (route.name === 'reader') {
    return (
      <div className={styles.shell}>
        <main ref={contentRef} className={styles.content}>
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
  }> = [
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
      key: 'search',
      icon: <Search size={20} aria-hidden="true" />,
      label: t('nav.search'),
      active: route.name === 'browse' && route.view.kind === 'search',
      onClick: () => navigate({ name: 'browse', view: { kind: 'search', query: '', sort: 'date', page: 1 } }),
    },
    {
      // One Library destination: favourites, account favourites,
      // history, collections and downloaded doujins all live inside
      // the Library page's tabs. Downloads *tracking* is the queue
      // drawer (topbar pill / Settings), not a dock page.
      key: 'library',
      icon: <Library size={20} aria-hidden="true" />,
      label: t('library.title'),
      badge: (library?.localFavorites.length ?? 0) + (library?.downloads.length ?? 0),
      active: route.name === 'library',
      onClick: () => navigate({ name: 'library' }),
    },
    {
      key: 'settings',
      icon: <Settings size={20} aria-hidden="true" />,
      label: t('nav.settings'),
      active: activeNav === 'settings',
      onClick: () => navigate({ name: 'settings' }),
    },
  ];

  const winControls = windowControlLayout(info?.platform, info?.windowControls);

  return (
    <div className={styles.shell}>
      <header className={`${styles.topbar} ${winControls.kind === 'native' ? styles.topbarMac : ''}`}>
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

        <form className={styles.searchForm} onSubmit={handleSearch}>
          <Search size={16} aria-hidden="true" className={styles.searchIcon} />
          <input
            type="search"
            data-testid="global-search"
            className={styles.searchInput}
            placeholder={t('topbar.searchPlaceholder')}
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
        </form>

        <div className={styles.topRight}>
          {auth?.cloudflareRequired ? (
            <button
              type="button"
              className={`${styles.pillButton} ${styles.pillWarn}`}
              onClick={() => void window.desktop?.auth.openCloudflareVerify()}
            >
              {t('topbar.cloudflare')}
            </button>
          ) : null}
          <button
            type="button"
            className={`${styles.pillButton} ${settings?.sfwBlur ? styles.pillActive : ''}`}
            disabled={!settings}
            onClick={() => {
              if (settings) void window.desktop?.settings.update({ sfwBlur: !settings.sfwBlur });
            }}
          >
            {settings?.sfwBlur ? t('topbar.blurOn') : t('topbar.blurOff')}
          </button>
          <button
            type="button"
            className={`${styles.pillButton} ${activeQueueCount > 0 ? styles.pillActive : ''}`}
            data-testid="queue-pill"
            title={queueLabel}
            aria-expanded={queueOpen}
            onClick={() => setQueueOpen((v) => !v)}
          >
            <Download size={14} aria-hidden="true" /> {queueLabel}
          </button>
          {blacklistCount > 0 ? (
            <button
              type="button"
              className={styles.pillButton}
              data-testid="blacklist-pill"
              title={t('settings.auth.blacklistCount', { count: blacklistCount })}
              aria-label={t('settings.auth.blacklistCount', { count: blacklistCount })}
              onClick={() => navigate({ name: 'settings' })}
            >
              <Ban size={14} aria-hidden="true" /> {blacklistCount}
            </button>
          ) : null}
          <button
            type="button"
            data-testid="adshield-pill"
            data-state={
              !adshield?.enabled ? 'disabled' : adshield.working ? 'working' : 'not-working'
            }
            className={`${styles.pillButton} ${
              !adshield?.enabled ? '' : adshield.working ? styles.pillGood : styles.pillBad
            }`}
            title={t('topbar.adshield', { count: adshield?.blockedCount ?? 0 })}
            aria-label={t('topbar.adshield', { count: adshield?.blockedCount ?? 0 })}
            onClick={() => navigate({ name: 'settings' })}
          >
            <Shield size={14} aria-hidden="true" fill={adshield?.working ? 'currentColor' : 'none'} />
            {(adshield?.blockedCount ?? 0) > 0 ? ` ${adshield?.blockedCount}` : ''}
          </button>
          <button
            type="button"
            className={styles.pillButton}
            onClick={() => navigate({ name: 'settings' })}
          >
            {auth?.isAuthenticated && auth.user ? auth.user.username : t('settings.auth.login')}
          </button>

        </div>
        <WindowControls platform={info?.platform} controls={info?.windowControls} />
      </header>

      <main ref={contentRef} className={styles.content}>
        {content}
      </main>

      <DownloadQueueDrawer
        open={queueOpen}
        onClose={() => setQueueOpen(false)}
        settings={settings}
        onSettings={onSettings}
      />

      <nav className={styles.dock} aria-label={t('nav.dashboard')}>
        {dockItems.map((item) => (
          <button
            key={item.key}
            type="button"
            data-testid={`dock-${item.key}`}
            className={`${styles.dockItem} ${item.active ? styles.dockItemActive : ''}`}
            aria-current={item.active ? 'page' : undefined}
            aria-label={item.label}
            title={item.label}
            onClick={item.onClick}
          >
            <span className={styles.dockIcon} aria-hidden="true">{item.icon}</span>
            {item.badge ? <span className={styles.dockBadge}>{item.badge}</span> : null}
          </button>
        ))}
      </nav>
    </div>
  );
}

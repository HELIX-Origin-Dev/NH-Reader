import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppSettings,
  AuthState,
  CacheStats,
  DownloadProgress,
  LibraryState,
  NhGallerySummary,
} from '@shared/types';
import { DEFAULT_FILTER_SETTINGS, filterGalleries } from '@shared/filterEngine';
import { ArrowRight, ChevronLeft, ChevronRight, Clock, Database, Dices, Download, Flame, Heart, History, Layers, Lock, type LucideIcon } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider';
import { navigate } from '../app/useRoute';
import { formatBytes } from '../app/formatBytes';
import { useGridColumns } from '../app/useGridColumns';
import { pickRandomGallery } from '../app/randomGallery';
import { GalleryCard } from '../components/GalleryCard';
import { MirrorImage } from '../components/MirrorImage';
import { CoverImage } from '../components/CoverImage';
import styles from './dashboard.module.scss';

/**
 * Dashboard — the landing surface (user structure for NH/R34V): header,
 * Popular spotlight hero (auto-cycling) on top, stats row just below it,
 * a single-row Latest rail under the stats, then the remaining panels
 * (Continue Reading / Downloads / Favourites / Collections). Data via the
 * same bridge calls Discover uses, filtered client-side like Browse;
 * local data stays live via the library/download change events.
 */
const ACTIVE_DOWNLOAD_STATUSES = new Set(['queued', 'downloading', 'retrying', 'packing']);

/**
 * Empty widget state: the slot keeps its designed size whether used
 * or not — an icon in a soft disc plus one short, encouraging line
 * telling the user what belongs here and how to fill it.
 */
function EmptyState({ icon: Icon, children }: { icon: LucideIcon; children: string }) {
  return (
    <div className={styles.emptyState}>
      <span className={styles.emptyIcon} aria-hidden="true">
        <Icon size={20} />
      </span>
      <p>{children}</p>
    </div>
  );
}

interface DashboardPageProps {
  settings: AppSettings | null;
}

export function DashboardPage({ settings }: DashboardPageProps) {
  const { t } = useI18n();
  const [library, setLibrary] = useState<LibraryState | null>(null);
  const [activeDownloads, setActiveDownloads] = useState<DownloadProgress[]>([]);
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [auth, setAuth] = useState<AuthState | null>(null);
  const { cols: gridCols, isMobile: gridIsMobile } = useGridColumns();
  const [popularRaw, setPopularRaw] = useState<NhGallerySummary[]>([]);
  const [latestRaw, setLatestRaw] = useState<NhGallerySummary[]>([]);
  const [heroIdx, setHeroIdx] = useState(0);
  const [heroPaused, setHeroPaused] = useState(false);

  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    let cancelled = false;

    void desktop.library.get().then((state) => {
      if (!cancelled) setLibrary(state);
    });
    void desktop.downloads.getActive().then((list) => {
      if (!cancelled) setActiveDownloads(list.filter((p) => ACTIVE_DOWNLOAD_STATUSES.has(p.status)));
    });
    void desktop.api
      .getCacheStats()
      .then((stats) => {
        if (!cancelled) setCacheStats(stats);
      })
      .catch(() => {});
    void desktop.auth.getState().then((state) => {
      if (!cancelled) setAuth(state);
    });
    // Discovery rails (raw first pages; filtering happens in the
    // memos below so settings/blacklist changes re-filter live).
    // Failures just omit the rails — the dashboard is local-first.
    void desktop.api
      .getPopular()
      .then((pop) => {
        if (!cancelled) setPopularRaw(pop);
      })
      .catch(() => {});
    void desktop.api
      .getLatest(1)
      .then((res) => {
        if (!cancelled) setLatestRaw(res.result);
      })
      .catch(() => {});

    const offAuth = desktop.on.authChanged(setAuth);
    const offLibrary = desktop.on.libraryChanged(setLibrary);
    const offProgress = desktop.on.downloadProgress((progress) => {
      setActiveDownloads((prev) => {
        const rest = prev.filter((p) => p.galleryId !== progress.galleryId);
        return ACTIVE_DOWNLOAD_STATUSES.has(progress.status) ? [...rest, progress] : rest;
      });
    });

    return () => {
      cancelled = true;
      offAuth();
      offLibrary();
      offProgress();
    };
  }, []);

  // Signed-out lock (once auth state has loaded): covers stay blurred
  // with no hover reveal until sign-in. Blur is part of the login gate
  // now, not a separate toggleable setting.
  const locked = auth !== null && !auth.isAuthenticated;
  const thumbClass = locked ? `${styles.thumb} ${styles.thumbLocked}` : styles.thumb;

  const offlineTotalBytes = useMemo(
    () => (library?.downloads ?? []).reduce((sum, d) => sum + (d.sizeBytes || 0), 0),
    [library]
  );
  const downloadedIds = useMemo(
    () => new Set((library?.downloads ?? []).map((d) => d.galleryId)),
    [library]
  );

  const blacklistIds = auth?.accountBlacklistIds ?? [];
  const popularVisible = useMemo(
    () => (settings ? filterGalleries(popularRaw, settings.filters, blacklistIds).visible : popularRaw),
    [popularRaw, settings, blacklistIds]
  );
  const latestVisible = useMemo(
    () => (settings ? filterGalleries(latestRaw, settings.filters, blacklistIds).visible : latestRaw),
    [latestRaw, settings, blacklistIds]
  );

  // Popular spotlight (LZ dashboard pattern): one wide featured card that
  // auto-cycles the full popular list in a constant circular cycle — no
  // hard limit (the old slice-to-fit count was for the retired strip),
  // pausing on hover/focus.
  const popularRail = popularVisible;
  const heroIndex = popularRail.length ? Math.min(heroIdx, popularRail.length - 1) : 0;
  const heroItem = popularRail[heroIndex];
  useEffect(() => {
    if (heroPaused || popularRail.length <= 1) return undefined;
    const timer = setInterval(() => {
      setHeroIdx((prev) => (prev + 1) % popularRail.length);
    }, 6500);
    return () => clearInterval(timer);
  }, [heroPaused, popularRail.length]);

  // Touch pause: hold the cycle while touching, resume after a short
  // idle beat (mobile single-slot rail pattern).
  const touchResumeRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (touchResumeRef.current) clearTimeout(touchResumeRef.current);
    },
    []
  );
  const pauseForTouch = () => {
    setHeroPaused(true);
    if (touchResumeRef.current) clearTimeout(touchResumeRef.current);
  };
  const resumeAfterTouch = () => {
    if (touchResumeRef.current) clearTimeout(touchResumeRef.current);
    touchResumeRef.current = setTimeout(() => setHeroPaused(false), 4000);
  };
  const stepHero = (dir: 1 | -1) => {
    if (popularRail.length <= 1) return;
    setHeroIdx((prev) => (prev + dir + popularRail.length) % popularRail.length);
  };

  const openHistoryItem = (galleryId: number, lastPage: number) => {
    if (downloadedIds.has(galleryId)) {
      navigate({ name: 'reader', galleryId, page: lastPage, offline: true });
    } else {
      navigate({ name: 'gallery', galleryId });
    }
  };

  // Random pick lands on the info page (filter/blacklist-respecting); the
  // user then chooses to read.
  const openRandom = () => {
    const desktop = window.desktop;
    if (!desktop) return;
    void pickRandomGallery(
      desktop,
      settings?.filters ?? DEFAULT_FILTER_SETTINGS,
      auth?.accountBlacklistIds ?? []
    )
      .then((gallery) => {
        if (gallery) navigate({ name: 'gallery', galleryId: gallery.id });
      })
      .catch(() => undefined);
  };

  const history = library?.history ?? [];
  const downloads = library?.downloads ?? [];

  // Unified favourites (app-wide no local/account separation): local
  // library favourites + account favourites (page 1, main-cached),
  // deduped by id and sorted by name — one list, no source distinction.
  const [accountFavs, setAccountFavs] = useState<NhGallerySummary[]>([]);
  const signedInDash = Boolean(auth?.isAuthenticated);
  useEffect(() => {
    if (!signedInDash) {
      setAccountFavs([]);
      return;
    }
    let cancelled = false;
    void window.desktop?.auth
      .getFavorites(1)
      .then((res) => {
        if (!cancelled) setAccountFavs(res.result ?? []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [signedInDash]);
  const favourites = useMemo(() => {
    const seen = new Set<number>();
    const out: { galleryId: number; title: string; thumbnailUrl: string; numPages: number }[] = [];
    for (const f of library?.localFavorites ?? []) {
      seen.add(f.galleryId);
      out.push(f);
    }
    for (const g of accountFavs) {
      if (!seen.has(g.id)) {
        seen.add(g.id);
        out.push({
          galleryId: g.id,
          title: g.english_title || g.japanese_title || `#${g.id}`,
          thumbnailUrl: g.thumbnailUrl ?? g.thumbnail,
          numPages: g.num_pages,
        });
      }
    }
    out.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));
    return out;
  }, [library, accountFavs]);

  // Read Later strip source: first collection that actually has items.
  const upNextCollection =
    library?.collections.find((c) => (c.items?.length ?? 0) > 0) ?? null;

  return (
    <section className={styles.page}>
      <div className={styles.header}>
        <div>
          <h1 className={styles.pageTitle}>{t('nav.dashboard')}</h1>
          <p className={styles.subtitle}>{t('dashboard.subtitle')}</p>
        </div>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.secondaryButton}
            data-testid="dashboard-random"
            onClick={openRandom}
          >
            <Dices size={14} aria-hidden="true" /> {t('nav.random')}
          </button>
          <button
            type="button"
            className={styles.primaryButton}
            onClick={() => navigate({ name: 'discover' })}
          >
            {t('nav.discover')} <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Popular spotlight directly under the header (LZ dashboard anatomy):
          one wide auto-cycling featured card over the full popular list
          (nhentai's popular payload is a fixed small list — 5 items live
          verified — so dots always fit), pausing on hover/focus. */}
      {heroItem && (
        <section
          className={styles.popularHero}
          aria-label={t('discover.popularTitle')}
          onMouseEnter={() => setHeroPaused(true)}
          onMouseLeave={() => setHeroPaused(false)}
          onFocus={() => setHeroPaused(true)}
          onBlur={() => setHeroPaused(false)}
          onTouchStart={pauseForTouch}
          onTouchEnd={resumeAfterTouch}
        >
            <button
              type="button"
              className={styles.popularHeroCard}
              data-testid="dashboard-popular-hero"
              onClick={() => navigate({ name: 'gallery', galleryId: heroItem.id })}
            >
              <MirrorImage
                className={locked ? styles.popularHeroCoverLocked : styles.popularHeroCover}
                src={heroItem.thumbnailUrl}
                relPath={heroItem.thumbnail}
                galleryId={heroItem.id}
                kind="thumb"
                alt=""
                loading="eager"
              />
              <span className={styles.popularHeroOverlay}>
                <span className={styles.popularHeroBadge}>
                  <Flame size={12} aria-hidden="true" /> {t('discover.popularTitle')}
                </span>
                <span className={styles.popularHeroTitle}>
                  {heroItem.english_title || heroItem.japanese_title || `#${heroItem.id}`}
                </span>
                <span className={styles.popularHeroMeta}>
                  <span>#{heroItem.id}</span>
                  <span>{heroItem.num_pages}p</span>
                  <span>
                    <Heart size={12} aria-hidden="true" /> {heroItem.num_favorites.toLocaleString()}
                  </span>
                </span>
              </span>
            </button>
            {popularRail.length > 1 ? (
              <>
                <button
                  type="button"
                  className={`${styles.popularHeroNav} ${styles.popularHeroPrev}`}
                  data-testid="dashboard-popular-prev"
                  aria-label={t('browse.prev')}
                  onClick={() => stepHero(-1)}
                >
                  <ChevronLeft size={18} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={`${styles.popularHeroNav} ${styles.popularHeroNext}`}
                  data-testid="dashboard-popular-next"
                  aria-label={t('browse.next')}
                  onClick={() => stepHero(1)}
                >
                  <ChevronRight size={18} aria-hidden="true" />
                </button>
              </>
            ) : null}
            {popularRail.length > 1 ? (
              <div className={styles.popularHeroDots} role="group" aria-label={t('discover.popularTitle')}>
                {popularRail.map((item, index) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`${styles.popularHeroDot} ${index === heroIndex ? styles.popularHeroDotActive : ''}`}
                    onClick={() => setHeroIdx(index)}
                    aria-label={item.english_title || item.japanese_title || undefined}
                  />
                ))}
              </div>
            ) : null}
        </section>
      )}

      {/* UI structure never changes with login state (user direction
          2026-12-20): every stat card/panel always renders; signed-out
          only the VALUES swap to a lock placeholder. */}
      <section className={styles.stats}>
        <button
          type="button"
          className={styles.statCard}
          onClick={() => navigate({ name: 'library', tab: 'favourites' })}
        >
          <span className={styles.statIcon} aria-hidden="true"><Heart size={18} /></span>
          <span className={styles.statBody}>
            <strong>{locked ? '—' : favourites.length}</strong>
            <span>{t('library.tab.favourites')}</span>
          </span>
        </button>
        <button
          type="button"
          className={styles.statCard}
          onClick={() => navigate({ name: 'library', tab: 'collections' })}
        >
          <span className={styles.statIcon} aria-hidden="true"><Layers size={18} /></span>
          <span className={styles.statBody}>
            <strong>{locked ? '—' : (library?.collections.length ?? 0)}</strong>
            <span>{t('dashboard.collections')}</span>
          </span>
        </button>
        <button
          type="button"
          className={styles.statCard}
          onClick={() => navigate({ name: 'library', tab: 'history' })}
        >
          <span className={styles.statIcon} aria-hidden="true"><History size={18} /></span>
          <span className={styles.statBody}>
            <strong>{locked ? '—' : history.length}</strong>
            <span>{t('library.tab.history')}</span>
          </span>
        </button>
        <button
          type="button"
          className={styles.statCard}
          onClick={() => navigate({ name: 'downloads' })}
        >
          <span className={styles.statIcon} aria-hidden="true"><Download size={18} /></span>
          <span className={styles.statBody}>
            <strong>{locked ? '—' : downloads.length}</strong>
            <span>
              {t('library.tab.downloads')}
              {locked ? '' : ` · ${formatBytes(offlineTotalBytes)}`}
            </span>
          </span>
        </button>
        <button
          type="button"
          className={styles.statCard}
          onClick={() => navigate({ name: 'settings' })}
        >
          <span className={styles.statIcon} aria-hidden="true"><Database size={18} /></span>
          <span className={styles.statBody}>
            <strong>{cacheStats ? cacheStats.entries : '—'}</strong>
            <span>
              {t('dashboard.cache')}
              {cacheStats ? ` · ${formatBytes(cacheStats.bytes)}` : ''}
            </span>
          </span>
        </button>
      </section>

      {/* ── Dashboard widgets ──────────────────────────────────────
          Reader-app dashboard anatomy (Mihon/Suwayomi pattern): a
          Continue Reading carousel first, then a wide content column
          (favourites cover wall) beside a stacked sidebar (downloads
          queue + collections). Locked state swaps contents only. */}
      <section className={styles.widget}>
        <div className={styles.widgetHead}>
          <h2><Clock size={17} aria-hidden="true" /> {t('dashboard.continueReading')}</h2>
          <button type="button" className={styles.linkButton} onClick={() => navigate({ name: 'library', tab: 'history' })}>
            {t('library.tab.history')} <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>
        {locked ? (
          <EmptyState icon={Lock}>{t('gallery.signInRequired')}</EmptyState>
        ) : history.length === 0 ? (
          <EmptyState icon={History}>{t('dashboard.continueEmpty')}</EmptyState>
        ) : (
          <div className={styles.resumeRail}>
            {history.slice(0, 6).map((h) => {
              const pct = h.numPages > 0 ? Math.min(100, Math.round(((h.lastPage - 1) / h.numPages) * 100)) : 0;
              return (
                <button key={h.galleryId} type="button" className={styles.resumeCard} onClick={() => openHistoryItem(h.galleryId, h.lastPage)}>
                  <MirrorImage className={thumbClass} src={h.thumbnailUrl} galleryId={h.galleryId} kind="thumb" alt="" loading="lazy" />
                  <span className={styles.meta}>
                    <strong>{h.title}</strong>
                    <span>{t('dashboard.progress', { last: h.lastPage, total: h.numPages })}</span>
                    <span className={styles.progressTrack}><span className={styles.progressBar} style={{ width: `${pct}%` }} /></span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      <div className={styles.dashCols}>
        <section className={styles.widget}>
          <div className={styles.widgetHead}>
            <h2><Heart size={17} aria-hidden="true" /> {t('dashboard.recentFavorites')}</h2>
            <button type="button" className={styles.linkButton} onClick={() => navigate({ name: 'library', tab: 'favourites' })}>
              {t('library.tab.favourites')} <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
          {locked ? (
            <EmptyState icon={Lock}>{t('gallery.signInRequired')}</EmptyState>
          ) : favourites.length === 0 ? (
            <EmptyState icon={Heart}>{t('dashboard.favoritesEmpty')}</EmptyState>
          ) : (
            <div className={styles.favGrid}>
              {favourites.slice(0, 8).map((f) => (
                <button key={f.galleryId} type="button" className={styles.favTile} onClick={() => navigate({ name: 'gallery', galleryId: f.galleryId })}>
                  <MirrorImage className={thumbClass} src={f.thumbnailUrl} galleryId={f.galleryId} kind="thumb" alt="" loading="lazy" />
                  <strong>{f.title}</strong>
                  <span>{t('library.pageCount', { count: f.numPages })}</span>
                </button>
              ))}
            </div>
          )}
        </section>

        <div className={styles.sideStack}>
          <section className={styles.widget}>
            <div className={styles.widgetHead}>
              <h2><Download size={17} aria-hidden="true" /> {activeDownloads.length > 0 ? t('dashboard.downloadingNow') : t('dashboard.recentDownloads')}</h2>
              <button type="button" className={styles.linkButton} onClick={() => navigate({ name: 'downloads' })}>
                {t('library.tab.downloads')} <ArrowRight size={14} aria-hidden="true" />
              </button>
            </div>
            {locked ? (
              <EmptyState icon={Lock}>{t('gallery.signInRequired')}</EmptyState>
            ) : activeDownloads.length > 0 ? (
              <div className={styles.miniList}>
                {activeDownloads.slice(0, 4).map((d) => {
                  const pct = d.totalPages > 0 ? Math.min(100, Math.round((d.completedPages / d.totalPages) * 100)) : 0;
                  return (
                    <button key={d.galleryId} type="button" className={styles.miniRow} onClick={() => navigate({ name: 'downloads' })}>
                      <span className={styles.thumbFallback} aria-hidden="true"><Download size={20} /></span>
                      <span className={styles.meta}>
                        <strong>{d.title}</strong>
                        <span>{d.completedPages} / {d.totalPages} · {d.status}</span>
                        <span className={styles.progressTrack}><span className={styles.progressBar} style={{ width: `${pct}%` }} /></span>
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : downloads.length === 0 ? (
              <EmptyState icon={Download}>{t('dashboard.downloadsEmpty')}</EmptyState>
            ) : (
              <div className={styles.miniList}>
                {downloads.slice(0, 4).map((d) => (
                  <button key={d.galleryId} type="button" className={styles.miniRow} onClick={() => openHistoryItem(d.galleryId, 1)}>
                    <CoverImage className={thumbClass} coverPath={d.coverPath} galleryId={d.galleryId} alt="" loading="lazy" />
                    <span className={styles.meta}>
                      <strong>{d.title}</strong>
                      <span>{d.format.toUpperCase()} · {formatBytes(d.sizeBytes)} · {t('library.pageCount', { count: d.numPages })}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className={styles.widget}>
            <div className={styles.widgetHead}>
              <h2><Layers size={17} aria-hidden="true" /> {t('library.tab.collections')}</h2>
              <button type="button" className={styles.linkButton} onClick={() => navigate({ name: 'library', tab: 'collections' })}>
                {t('library.tab.collections')} <ArrowRight size={14} aria-hidden="true" />
              </button>
            </div>
            {locked ? (
              <EmptyState icon={Lock}>{t('gallery.signInRequired')}</EmptyState>
            ) : library?.collections.length ? (
              <div className={styles.collList}>
                {library.collections.slice(0, 4).map((collection) => {
                  const firstItem = (collection.items ?? [])[0];
                  return (
                    <button key={collection.id} type="button" className={styles.collRow} onClick={() => navigate({ name: 'library', tab: 'collections' })}>
                      {firstItem?.thumbnailUrl ? (
                        <MirrorImage className={thumbClass} src={firstItem.thumbnailUrl} galleryId={firstItem.galleryId} kind="thumb" alt="" loading="lazy" />
                      ) : (
                        <span className={styles.thumbFallback} aria-hidden="true"><Layers size={20} /></span>
                      )}
                      <span className={styles.meta}>
                        <strong>{collection.name}</strong>
                        <span>{t('library.collections.itemCount', { count: collection.galleryIds.length })}</span>
                      </span>
                      <ArrowRight size={16} aria-hidden="true" className={styles.rowChevron} />
                    </button>
                  );
                })}
              </div>
            ) : (
              <EmptyState icon={Layers}>{t('library.collections.empty')}</EmptyState>
            )}
          </section>
        </div>
      </div>

      {!locked && upNextCollection ? (
        <section className={styles.widget}>
          <div className={styles.widgetHead}>
            <h2><Layers size={17} aria-hidden="true" /> {upNextCollection.name}</h2>
            <button type="button" className={styles.linkButton} onClick={() => navigate({ name: 'library', tab: 'collections' })}>
              {t('library.tab.collections')} <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
          <div className={styles.stripGrid}>
            {(upNextCollection.items ?? []).slice(0, 8).map((item) => (
              <button key={item.galleryId} type="button" className={styles.stripTile} onClick={() => navigate({ name: 'gallery', galleryId: item.galleryId })}>
                <MirrorImage className={thumbClass} src={item.thumbnailUrl} galleryId={item.galleryId} kind="thumb" alt="" loading="lazy" />
                <strong>{item.title}</strong>
                {item.numPages > 0 ? <span>{t('library.pageCount', { count: item.numPages })}</span> : null}
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {latestVisible.length > 0 && (
        <section className={styles.widget} aria-label={t('discover.latestTitle')}>
          <div className={styles.widgetHead}>
            <h2><Clock size={17} aria-hidden="true" /> {t('discover.latestTitle')}</h2>
            <button type="button" className={styles.linkButton} onClick={() => navigate({ name: 'discover' })}>
              {t('discover.viewAll')} <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
          <ul className={styles.latestRow}>
            {latestVisible.slice(0, gridCols * (gridIsMobile ? 2 : 1)).map((item) => (
              <li key={`lat-${item.id}`}>
                <GalleryCard gallery={item} locked={locked} onOpen={(galleryId) => navigate({ name: 'gallery', galleryId })} />
              </li>
            ))}
          </ul>
        </section>
      )}

    </section>
  );
}

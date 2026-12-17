import { useEffect, useMemo, useState } from 'react';
import type {
  AdShieldStats,
  AppSettings,
  AuthState,
  CacheStats,
  DownloadProgress,
  LibraryState,
  NhGallerySummary,
} from '@shared/types';
import { DEFAULT_FILTER_SETTINGS, filterGalleries } from '@shared/filterEngine';
import { ArrowRight, Clock, Database, Dices, Download, Flame, Heart, History, Layers, Shield, type LucideIcon } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider';
import { navigate } from '../app/useRoute';
import { formatBytes } from '../app/formatBytes';
import { pickRandomGallery } from '../app/randomGallery';
import { GalleryCard } from '../components/GalleryCard';
import { MirrorImage } from '../components/MirrorImage';
import styles from './dashboard.module.scss';

/**
 * Dashboard — the landing surface: library/download/cache stats up top,
 * then Continue Reading, Downloads (live progress when active) and Recent
 * Favourites panels, followed by the Popular/Latest discovery rails
 * (org dashboard pattern; data via the same bridge calls Discover
 * uses, filtered client-side like Browse). All local data stays live
 * via the library/download/adshield change events.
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
  const [adshield, setAdshield] = useState<AdShieldStats | null>(null);
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [auth, setAuth] = useState<AuthState | null>(null);
  const [popularRaw, setPopularRaw] = useState<NhGallerySummary[]>([]);
  const [latestRaw, setLatestRaw] = useState<NhGallerySummary[]>([]);

  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    let cancelled = false;

    void desktop.library.get().then((state) => {
      if (!cancelled) setLibrary(state);
    });
    void desktop.downloads.getActive().then((list) => {
      if (!cancelled) setActiveDownloads(list);
    });
    void desktop.adshield.getStats().then((stats) => {
      if (!cancelled) setAdshield(stats);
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
    const offAdshield = desktop.on.adshieldUpdated(setAdshield);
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
      offAdshield();
      offProgress();
    };
  }, []);

  const blur = settings?.sfwBlur ?? false;
  const thumbClass = blur ? `${styles.thumb} ${styles.thumbBlur}` : styles.thumb;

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

  const openHistoryItem = (galleryId: number, lastPage: number) => {
    if (downloadedIds.has(galleryId)) {
      navigate({ name: 'reader', galleryId, page: lastPage, offline: true });
    } else {
      navigate({ name: 'gallery', galleryId });
    }
  };

  // Random pick straight into the reader (filter/blacklist-respecting).
  const openRandom = () => {
    const desktop = window.desktop;
    if (!desktop) return;
    void pickRandomGallery(
      desktop,
      settings?.filters ?? DEFAULT_FILTER_SETTINGS,
      auth?.accountBlacklistIds ?? []
    )
      .then((gallery) => {
        if (gallery) navigate({ name: 'reader', galleryId: gallery.id, page: 1, offline: false });
      })
      .catch(() => undefined);
  };

  const history = library?.history ?? [];
  const favourites = library?.localFavorites ?? [];
  const downloads = library?.downloads ?? [];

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

      <section className={styles.stats}>
        <button
          type="button"
          className={styles.statCard}
          onClick={() => navigate({ name: 'library', tab: 'favourites' })}
        >
          <span className={styles.statIcon} aria-hidden="true"><Heart size={18} /></span>
          <span className={styles.statBody}>
            <strong>{favourites.length}</strong>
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
            <strong>{library?.collections.length ?? 0}</strong>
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
            <strong>{history.length}</strong>
            <span>{t('library.tab.history')}</span>
          </span>
        </button>
        <button
          type="button"
          className={styles.statCard}
          onClick={() => navigate({ name: 'library', tab: 'downloads' })}
        >
          <span className={styles.statIcon} aria-hidden="true"><Download size={18} /></span>
          <span className={styles.statBody}>
            <strong>{downloads.length}</strong>
            <span>
              {t('library.tab.downloads')} · {formatBytes(offlineTotalBytes)}
            </span>
          </span>
        </button>
        <button
          type="button"
          className={styles.statCard}
          onClick={() => navigate({ name: 'settings' })}
        >
          <span className={styles.statIcon} aria-hidden="true"><Shield size={18} /></span>
          <span className={styles.statBody}>
            <strong>{adshield?.blockedCount ?? '—'}</strong>
            <span>AdShield</span>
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

      <div className={styles.split}>
        <section className={`${styles.panel} ${styles.panelContinue}`}>
          <div className={styles.panelHeader}>
            <h2>{t('dashboard.continueReading')}</h2>
            <button
              type="button"
              className={styles.linkButton}
              onClick={() => navigate({ name: 'library', tab: 'history' })}
            >
              {t('library.tab.history')} <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
          {history.length === 0 ? (
            <EmptyState icon={History}>{t('dashboard.continueEmpty')}</EmptyState>
          ) : (
            <div className={styles.continueGrid}>
              {history.slice(0, 6).map((h) => {
                const pct = h.numPages > 0 ? Math.min(100, Math.round(((h.lastPage - 1) / h.numPages) * 100)) : 0;
                return (
                  <button
                    key={h.galleryId}
                    type="button"
                    className={styles.row}
                    onClick={() => openHistoryItem(h.galleryId, h.lastPage)}
                  >
                    <MirrorImage className={thumbClass} src={h.thumbnailUrl} galleryId={h.galleryId} kind="thumb" alt="" loading="lazy" />
                    <span className={styles.rowMeta}>
                      <strong>{h.title}</strong>
                      <span>{t('dashboard.progress', { last: h.lastPage, total: h.numPages })}</span>
                      <span className={styles.progressTrack}>
                        <span className={styles.progressBar} style={{ width: `${pct}%` }} />
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className={`${styles.panel} ${styles.panelDownloads}`}>
          <div className={styles.panelHeader}>
            <h2>
              {activeDownloads.length > 0 ? t('dashboard.downloadingNow') : t('dashboard.recentDownloads')}
            </h2>
            <button
              type="button"
              className={styles.linkButton}
              onClick={() => navigate({ name: 'library', tab: 'downloads' })}
            >
              {t('library.tab.downloads')} <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
          {activeDownloads.length > 0 ? (
            <div className={styles.rows}>
              {activeDownloads.slice(0, 6).map((d) => {
                const pct = d.totalPages > 0 ? Math.min(100, Math.round((d.completedPages / d.totalPages) * 100)) : 0;
                return (
                  <button
                    key={d.galleryId}
                    type="button"
                    className={styles.row}
                    onClick={() => navigate({ name: 'library', tab: 'downloads' })}
                  >
                    <span className={styles.thumbFallback} aria-hidden="true"><Download size={20} /></span>
                    <span className={styles.rowMeta}>
                      <strong>{d.title}</strong>
                      <span>
                        {d.completedPages} / {d.totalPages} · {d.status}
                      </span>
                      <span className={styles.progressTrack}>
                        <span className={styles.progressBar} style={{ width: `${pct}%` }} />
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          ) : downloads.length === 0 ? (
            <EmptyState icon={Download}>{t('dashboard.downloadsEmpty')}</EmptyState>
          ) : (
            <div className={styles.rows}>
              {downloads.slice(0, 6).map((d) => (
                <button
                  key={d.galleryId}
                  type="button"
                  className={styles.row}
                  onClick={() => openHistoryItem(d.galleryId, 1)}
                >
                  <MirrorImage
                    className={thumbClass}
                    src={d.coverPath ? `nh-local://page/${encodeURIComponent(d.coverPath)}` : ''}
                    galleryId={d.galleryId}
                    kind="thumb"
                    alt=""
                    loading="lazy"
                  />
                  <span className={styles.rowMeta}>
                    <strong>{d.title}</strong>
                    <span>
                      {d.format.toUpperCase()} · {formatBytes(d.sizeBytes)} · {t('library.pageCount', { count: d.numPages })}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className={`${styles.panel} ${styles.panelFavourites}`}>
          <div className={styles.panelHeader}>
            <h2>{t('dashboard.recentFavorites')}</h2>
            <button
              type="button"
              className={styles.linkButton}
              onClick={() => navigate({ name: 'library', tab: 'favourites' })}
            >
              {t('library.tab.favourites')} <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
          {favourites.length === 0 ? (
            <EmptyState icon={Heart}>{t('dashboard.favoritesEmpty')}</EmptyState>
          ) : (
            <ul className={styles.favGrid}>
              {favourites.slice(0, 10).map((f) => (
                <li key={f.galleryId}>
                  <GalleryCard
                    gallery={{
                      id: f.galleryId,
                      media_id: String(f.galleryId),
                      english_title: f.title,
                      japanese_title: null,
                      thumbnail: '',
                      thumbnail_width: 250,
                      thumbnail_height: 353,
                      num_pages: f.numPages,
                      num_favorites: 0,
                      tag_ids: [],
                      thumbnailUrl: f.thumbnailUrl,
                    }}
                    blur={blur}
                    onOpen={(galleryId) => navigate({ name: 'gallery', galleryId })}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={`${styles.panel} ${styles.panelCollections}`}>
          <div className={styles.panelHeader}>
            <h2>{t('library.tab.collections')}</h2>
            <button
              type="button"
              className={styles.linkButton}
              onClick={() => navigate({ name: 'library', tab: 'collections' })}
            >
              {t('library.tab.collections')} <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
          {library?.collections.length ? (
            <div className={styles.rows}>
              {library.collections.slice(0, 6).map((collection) => (
                <button
                  key={collection.id}
                  type="button"
                  className={styles.row}
                  onClick={() => navigate({ name: 'library', tab: 'collections' })}
                >
                  <span className={styles.rowMeta}>
                    <strong>{collection.name}</strong>
                    <span>
                      {t('library.collections.itemCount', { count: collection.galleryIds.length })}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <EmptyState icon={Layers}>{t('library.collections.empty')}</EmptyState>
          )}
        </section>
      </div>

      {popularVisible.length > 0 && (
        <section aria-label={t('discover.popularTitle')}>
          <div className={styles.panelHeader}>
            <h2>
              <Flame size={17} aria-hidden="true" /> {t('discover.popularTitle')}
            </h2>
            <button
              type="button"
              className={styles.linkButton}
              onClick={() => navigate({ name: 'browse', view: { kind: 'popular' } })}
            >
              {t('discover.viewAll')} <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
          <ul className={styles.favGrid}>
            {popularVisible.slice(0, 5).map((item) => (
              <li key={`pop-${item.id}`}>
                <GalleryCard
                  gallery={item}
                  blur={blur}
                  onOpen={(galleryId) => navigate({ name: 'gallery', galleryId })}
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      {latestVisible.length > 0 && (
        <section aria-label={t('discover.latestTitle')}>
          <div className={styles.panelHeader}>
            <h2>
              <Clock size={17} aria-hidden="true" /> {t('discover.latestTitle')}
            </h2>
            <button
              type="button"
              className={styles.linkButton}
              onClick={() => navigate({ name: 'discover' })}
            >
              {t('discover.viewAll')} <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
          <ul className={styles.favGrid}>
            {latestVisible.slice(0, 10).map((item) => (
              <li key={`lat-${item.id}`}>
                <GalleryCard
                  gallery={item}
                  blur={blur}
                  onOpen={(galleryId) => navigate({ name: 'gallery', galleryId })}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}

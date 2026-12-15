import { useCallback, useEffect, useMemo, useState } from 'react';
import { Dices, RefreshCw } from 'lucide-react';
import type { AppSettings, NhGallerySummary } from '@shared/types';
import { DEFAULT_FILTER_SETTINGS, buildSearchQuery, filterGalleries } from '@shared/filterEngine';
import { pickRandomGallery } from '../app/randomGallery';
import { collectVisiblePage } from '../app/feedPaging';
import { useI18n } from '../i18n/I18nProvider';
import { navigate } from '../app/useRoute';
import { GalleryCard } from '../components/GalleryCard';
import styles from './browse.module.scss';
import discoverStyles from './discover.module.scss';

/**
 * Discover — Popular rail pinned over the latest uploads (exactly two
 * rows of seven, backfilled), with the Cloudflare and
 * hidden-by-filters banners. No pagination here by design: this page
 * shows the newest uploads; paged browsing lives on Browse (which
 * sorts by latest). Filtering is client-side and visible, like Browse.
 */
interface DiscoverPageProps {
  settings: AppSettings | null;
}

interface FeedState {
  popular: NhGallerySummary[];
  latest: NhGallerySummary[];
  numPages: number;
  loading: boolean;
  error: boolean;
  /** Hidden count across backfilled latest server pages. */
  latestHidden?: number;
}

export function DiscoverPage({ settings }: DiscoverPageProps) {
  const { t } = useI18n();
  const [feed, setFeed] = useState<FeedState>({ popular: [], latest: [], numPages: 1, loading: true, error: false });
  const [blacklistIds, setBlacklistIds] = useState<number[]>([]);
  const [cloudflareRequired, setCloudflareRequired] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  // Latest uploads: exactly two rows of seven (the .latestGrid layout,
  // matching the Browse grid's card size), backfilled so filtering
  // never leaves the rows ragged.
  const latestLimit = 14;

  const load = useCallback(
    async () => {
      const desktop = window.desktop;
      if (!desktop) return;
      setFeed((prev) => ({ ...prev, loading: true, error: false }));
      try {
        const filters = settings?.filters ?? DEFAULT_FILTER_SETTINGS;
        // Popular is pinned above Latest on every page (pagination only
        // drives the Latest list below it), so it loads every time —
        // the client cache makes repeats near-free.
        let pop = await desktop.api.getPopular();
        // Top up a filtering-thinned Popular row from the paged
        // popular-sorted search so the rail always shows a full row.
        const popVisibleCount = filterGalleries(pop, filters, blacklistIds).visible.length;
        if (popVisibleCount < 5) {
          const extra = await collectVisiblePage({
            startPage: 1,
            fetchPage: (page) => desktop.api.search(buildSearchQuery('', filters), 'popular', page),
            filters,
            accountBlacklistIds: blacklistIds,
            targetCount: 5,
            maxServerPages: 3,
          });
          const seen = new Set(pop.map((g) => g.id));
          pop = [...pop, ...extra.visible.filter((g) => !seen.has(g.id))];
        }
        const lat = await collectVisiblePage({
          startPage: 1,
          fetchPage: (page) => desktop.api.getLatest(page),
          filters,
          accountBlacklistIds: blacklistIds,
          targetCount: latestLimit,
        });
        setFeed({
          popular: pop,
          latest: lat.visible,
          numPages: lat.numPages || 1,
          loading: false,
          error: false,
          latestHidden: lat.hiddenCount,
        });
      } catch {
        setFeed((prev) => ({ ...prev, loading: false, error: true }));
      }
    },
    [settings, blacklistIds, latestLimit]
  );

  useEffect(() => {
    void load();
  }, [load, refreshNonce]);

  // Account blacklist + Cloudflare state (same sources Browse uses).
  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    let cancelled = false;
    void desktop.auth.getState().then((state) => {
      if (!cancelled) {
        setBlacklistIds(state.accountBlacklistIds);
        setCloudflareRequired(state.cloudflareRequired);
      }
    });
    const offAuth = desktop.on.authChanged((state) => {
      setBlacklistIds(state.accountBlacklistIds);
      setCloudflareRequired(state.cloudflareRequired);
    });
    const offCf = desktop.on.cloudflareRequired(() => setCloudflareRequired(true));
    return () => {
      cancelled = true;
      offAuth();
      offCf();
    };
  }, []);

  const popFiltered = useMemo(
    () =>
      settings
        ? filterGalleries(feed.popular, settings.filters, blacklistIds)
        : { visible: feed.popular, hiddenCount: 0 },
    [feed.popular, settings, blacklistIds]
  );
  const latestFiltered = useMemo(
    () =>
      feed.latestHidden !== undefined
        ? { visible: feed.latest, hiddenCount: feed.latestHidden }
        : settings
          ? filterGalleries(feed.latest, settings.filters, blacklistIds)
          : { visible: feed.latest, hiddenCount: 0 },
    [feed.latest, feed.latestHidden, settings, blacklistIds]
  );
  // Random is an action (nhentai's random-gallery endpoint), not a
  // page — it lives as a button on the discovery surfaces, and unlike
  // the site it respects the blacklist/filters (bounded retries).
  const openRandom = useCallback(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    void pickRandomGallery(desktop, settings?.filters ?? DEFAULT_FILTER_SETTINGS, blacklistIds)
      .then((gallery) => {
        // Random is an action, not a page: it picks ONE doujin and
        // opens it straight into the reader.
        if (gallery) navigate({ name: 'reader', galleryId: gallery.id, page: 1, offline: false });
        else setRefreshNonce((n) => n + 1);
      })
      .catch(() => setRefreshNonce((n) => n + 1));
  }, [settings, blacklistIds]);

  const verifyCloudflare = useCallback(async () => {
    const desktop = window.desktop;
    if (!desktop) return;
    await desktop.auth.openCloudflareVerify();
    void load();
  }, [load]);

  return (
    <section className={styles.page}>
      {cloudflareRequired ? (
        <div className={discoverStyles.bannerWarn}>
          <span>{t('settings.auth.cloudflareRequired')}</span>
          <button type="button" className={styles.retry} onClick={() => void verifyCloudflare()}>
            {t('topbar.cloudflare')}
          </button>
        </div>
      ) : null}

      {feed.error ? (
        <div className={discoverStyles.bannerWarn}>
          <span>{t('browse.error')}</span>
          <button
            type="button"
            data-testid="discover-retry"
            className={styles.retry}
            onClick={() => setRefreshNonce((n) => n + 1)}
          >
            {t('browse.retry')}
          </button>
        </div>
      ) : null}

      {popFiltered.visible.length > 0 ? (
        <section>
          <div className={discoverStyles.sectionHeader}>
            <h2 className={discoverStyles.heading}>{t('discover.popularTitle')}</h2>
            <button
              type="button"
              className={styles.retry}
              onClick={() => navigate({ name: 'browse', view: { kind: 'popular' } })}
            >
              {t('discover.viewAll')}
            </button>
          </div>
          <ul className={styles.gridRail}>
            {popFiltered.visible.slice(0, 5).map((item) => (
              <li key={`pop-${item.id}`}>
                <GalleryCard
                  gallery={item}
                  blur={settings?.sfwBlur ?? false}
                  onOpen={(galleryId) => navigate({ name: 'gallery', galleryId })}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section>
        <div className={discoverStyles.sectionHeader}>
          <h2 className={discoverStyles.heading}>{t('discover.latestTitle')}</h2>
          <button
            type="button"
            className={styles.retry}
            data-testid="discover-random"
            onClick={openRandom}
          >
            <Dices size={14} aria-hidden="true" /> {t('nav.random')}
          </button>
          <button type="button" className={styles.retry} onClick={() => setRefreshNonce((n) => n + 1)}>
            <RefreshCw size={14} aria-hidden="true" /> {t('browse.retry')}
          </button>
        </div>

        {feed.loading ? (
          <p className={styles.notice}>{t('browse.loading')}</p>
        ) : latestFiltered.visible.length === 0 ? (
          <p className={styles.notice}>{t('browse.body')}</p>
        ) : (
          <ul className={styles.latestGrid}>
            {latestFiltered.visible.slice(0, latestLimit).map((item) => (
              <li key={`lat-${item.id}`}>
                <GalleryCard
                  gallery={item}
                  blur={settings?.sfwBlur ?? false}
                  onOpen={(galleryId) => navigate({ name: 'gallery', galleryId })}
                />
              </li>
            ))}
          </ul>
        )}

      </section>
    </section>
  );
}

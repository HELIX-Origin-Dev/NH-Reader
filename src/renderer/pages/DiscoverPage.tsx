import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dices, RefreshCw } from 'lucide-react';
import type { AppSettings, NhGallerySummary } from '@shared/types';
import { DEFAULT_FILTER_SETTINGS, buildSearchQuery, filterGalleries } from '@shared/filterEngine';
import { pickRandomGallery } from '../app/randomGallery';
import { buildFeedScopeKey } from '../app/feedPaging';
import { useI18n } from '../i18n/I18nProvider';
import { navigate } from '../app/useRoute';
import { useIsMobile } from '../app/useIsMobile';
import { GalleryCard } from '../components/GalleryCard';
import styles from './browse.module.scss';
import discoverStyles from './discover.module.scss';

/**
 * Discover — Popular rail (1 row of 8) pinned over the latest uploads
 * (4 rows of 8 = 32 items, sharing the main-process Dual-Phase API
 * Engine pool with Browse). Cached per filter scope so returning via
 * Back makes zero API calls.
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
  latestHidden?: number;
}

let discoverSnapshot: { scopeKey: string; popular: NhGallerySummary[]; latest: NhGallerySummary[]; numPages: number; latestHidden: number } | null = null;

export function DiscoverPage({ settings }: DiscoverPageProps) {
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const latestLimit = isMobile ? 8 : 32;
  const popularLimit = isMobile ? 4 : 8;
  const [feed, setFeed] = useState<FeedState>({ popular: [], latest: [], numPages: 1, loading: true, error: false });
  const [blacklistIds, setBlacklistIds] = useState<number[]>([]);
  const [authLoaded, setAuthLoaded] = useState(false);
  const [cloudflareRequired, setCloudflareRequired] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);

  // Account blacklist + Cloudflare state (same sources Browse uses).
  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) {
      setAuthLoaded(true);
      return;
    }
    let cancelled = false;
    const applyBlacklist = (ids: number[]) => {
      const sorted = [...ids].sort((a, b) => a - b);
      setBlacklistIds((prev) =>
        prev.length === sorted.length && prev.every((v, i) => v === sorted[i]) ? prev : sorted
      );
    };
    void desktop.auth
      .getState()
      .then((state) => {
        if (!cancelled) {
          applyBlacklist(state.accountBlacklistIds);
          setCloudflareRequired(state.cloudflareRequired);
          setAuthLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) setAuthLoaded(true);
      });
    const offAuth = desktop.on.authChanged((state) => {
      applyBlacklist(state.accountBlacklistIds);
      setCloudflareRequired(state.cloudflareRequired);
    });
    const offCf = desktop.on.cloudflareRequired(() => setCloudflareRequired(true));
    return () => {
      cancelled = true;
      offAuth();
      offCf();
    };
  }, []);

  const filters = settings?.filters ?? DEFAULT_FILTER_SETTINGS;
  const shapedLatest = useMemo(() => buildSearchQuery('', filters), [filters]);
  const latestFeedKey = shapedLatest ? `latest-shaped:${shapedLatest}` : 'latest';
  const scopeKey = useMemo(
    () => buildFeedScopeKey(latestFeedKey, filters, blacklistIds, latestLimit),
    [latestFeedKey, filters, blacklistIds, latestLimit]
  );

  const latestArgsRef = useRef({ filters });
  latestArgsRef.current = { filters };

  const load = useCallback(
    async (force = false) => {
      const desktop = window.desktop;
      if (!desktop || !authLoaded || !settings) return;
      if (!force && discoverSnapshot && discoverSnapshot.scopeKey === scopeKey) {
        setFeed({
          popular: discoverSnapshot.popular,
          latest: discoverSnapshot.latest,
          numPages: discoverSnapshot.numPages,
          loading: false,
          error: false,
          latestHidden: discoverSnapshot.latestHidden,
        });
        return;
      }
      setFeed((prev) => ({ ...prev, loading: true, error: false }));
      const { filters: curFilters } = latestArgsRef.current;
      try {
        const pop = await desktop.api.getPopular();
        const lat = await desktop.api.getFeedPage({
          kind: 'latest',
          page: 1,
          pageSize: latestLimit,
          filters: curFilters,
          forceRefresh: force,
        });
        discoverSnapshot = {
          scopeKey,
          popular: pop,
          latest: lat.items.slice(0, latestLimit),
          numPages: lat.totalPages,
          latestHidden: lat.hiddenCount,
        };
        setFeed({
          popular: pop,
          latest: lat.items.slice(0, latestLimit),
          numPages: lat.totalPages,
          loading: false,
          error: false,
          latestHidden: lat.hiddenCount,
        });
      } catch {
        setFeed((prev) => ({ ...prev, loading: false, error: true }));
      }
    },
    [authLoaded, Boolean(settings), scopeKey, latestLimit]
  );

  useEffect(() => {
    void load(refreshNonce > 0);
  }, [load, refreshNonce]);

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
        if (gallery) navigate({ name: 'reader', galleryId: gallery.id, page: 1, offline: false });
        else setRefreshNonce((n) => n + 1);
      })
      .catch(() => setRefreshNonce((n) => n + 1));
  }, [settings, blacklistIds]);

  const verifyCloudflare = useCallback(async () => {
    const desktop = window.desktop;
    if (!desktop) return;
    await desktop.auth.openCloudflareVerify();
    void load(true);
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
            {popFiltered.visible.slice(0, popularLimit).map((item) => (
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
          <button
            type="button"
            className={styles.retry}
            onClick={() => navigate({ name: 'browse', view: { kind: 'latest', page: 1 } })}
          >
            {t('discover.viewAll')}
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

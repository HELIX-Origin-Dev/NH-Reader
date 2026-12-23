import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dices, RefreshCw } from 'lucide-react';
import type { AppSettings, NhGallerySummary } from '@shared/types';
import { DEFAULT_FILTER_SETTINGS, buildSearchQuery, filterGalleries } from '@shared/filterEngine';
import { pickRandomGallery } from '../app/randomGallery';
import { buildFeedScopeKey } from '../app/feedPaging';
import { useI18n } from '../i18n/I18nProvider';
import { navigate } from '../app/useRoute';
import { useSignedIn } from '../app/useSignedIn';
import { useGridColumns } from '../app/useGridColumns';
import { GalleryCard } from '../components/GalleryCard';
import styles from './browse.module.scss';
import discoverStyles from './discover.module.scss';

/**
 * Discover — the latest uploads grid (same dynamic cap as Browse's
 * Newest page: cols × 4 rows, single feed page), sharing
 * the feed-engine pool with Browse. Popular is
 * not shown here: it lives on the Dashboard's cycling hero card.
 * Cached per filter scope so returning via Back makes zero API calls.
 */
interface DiscoverPageProps {
  settings: AppSettings | null;
}

interface FeedState {
  latest: NhGallerySummary[];
  numPages: number;
  loading: boolean;
  error: boolean;
  latestHidden?: number;
}

let discoverSnapshot: { scopeKey: string; latest: NhGallerySummary[]; numPages: number; latestHidden: number } | null = null;

export function DiscoverPage({ settings }: DiscoverPageProps) {
  const { t } = useI18n();
  const signedIn = useSignedIn();
  // Same dynamic page size as Browse's Newest page (cols × 4 rows via
  // the shared hook) — Discover is that single page, uncapped at render.
  const { pageSize: latestLimit } = useGridColumns();
  const [feed, setFeed] = useState<FeedState>({ latest: [], numPages: 1, loading: true, error: false });
  const [blacklistIds, setBlacklistIds] = useState<number[]>([]);
  const [authLoaded, setAuthLoaded] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);

  // Account blacklist state (same sources Browse uses).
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
          setAuthLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) setAuthLoaded(true);
      });
    const offAuth = desktop.on.authChanged((state) => {
      applyBlacklist(state.accountBlacklistIds);
    });
    return () => {
      cancelled = true;
      offAuth();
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
        const lat = await desktop.api.getFeedPage({
          kind: 'latest',
          page: 1,
          pageSize: latestLimit,
          filters: curFilters,
          forceRefresh: force,
        });
        discoverSnapshot = {
          scopeKey,
          latest: lat.items,
          numPages: lat.totalPages,
          latestHidden: lat.hiddenCount,
        };
        setFeed({
          latest: lat.items,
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
        if (gallery) navigate({ name: 'gallery', galleryId: gallery.id });
        else setRefreshNonce((n) => n + 1);
      })
      .catch(() => setRefreshNonce((n) => n + 1));
  }, [settings, blacklistIds]);

  return (
    <section className={styles.page}>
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

      <section>
        <div className={discoverStyles.sectionHeader}>
          <h2 className={discoverStyles.heading}>{t('discover.latestTitle')}</h2>
          <div className={discoverStyles.sectionActions}>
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
        </div>

        {feed.loading ? (
          <>
            <p className="visually-hidden" aria-live="polite">
              {t('browse.loading')}
            </p>
            <ul className={styles.skeletonGrid} aria-hidden="true">
              {Array.from({ length: latestLimit }).map((_, i) => (
                <li key={i} className={styles.skeletonCard} />
              ))}
            </ul>
          </>
        ) : latestFiltered.visible.length === 0 ? (
          <p className={styles.notice}>{t('browse.body')}</p>
        ) : (
          <ul className={styles.latestGrid}>
            {latestFiltered.visible.map((item) => (
              <li key={`lat-${item.id}`}>
                <GalleryCard
                  gallery={item}
                  locked={signedIn === false}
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

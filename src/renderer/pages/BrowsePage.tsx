import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AppSettings, NhGallerySummary, NhSortOrder, NhTag } from '@shared/types';
import { cycleTagChip, filterGalleries, tagChipState } from '@shared/filterEngine';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n';
import { navigate } from '../app/useRoute';
import type { BrowseView } from '../app/route';
import styles from './browse.module.scss';

/**
 * Browse — popular, latest, search and tag feeds.
 *
 * The feed data is fetched per view; **filtering is client-side and visible**:
 * `filterGalleries` runs over the page and the hidden count is shown, so the
 * user never wonders why a feed looks short. Tag rules are managed with the
 * org-standard chip cycle (filter → block → off) where tags appear — the tag
 * view header is one of those places.
 */
interface BrowsePageProps {
  view: BrowseView;
  settings: AppSettings | null;
}

const VIEW_TITLES: Record<BrowseView['kind'], MessageKey> = {
  popular: 'browse.popularTitle',
  latest: 'browse.latestTitle',
  search: 'browse.searchTitle',
  tag: 'browse.tagTitle',
};

const SORT_KEYS: Record<NhSortOrder, MessageKey> = {
  date: 'browse.sortDate',
  popular: 'browse.sortPopular',
  'popular-today': 'browse.sortPopularToday',
  'popular-week': 'browse.sortPopularWeek',
  'popular-month': 'browse.sortPopularMonth',
};

interface FeedState {
  loading: boolean;
  error: boolean;
  items: NhGallerySummary[];
  numPages: number;
}

const EMPTY_FEED: FeedState = { loading: true, error: false, items: [], numPages: 1 };

export function BrowsePage({ view, settings }: BrowsePageProps) {
  const { t } = useI18n();
  const [feed, setFeed] = useState<FeedState>(EMPTY_FEED);
  const [blacklistIds, setBlacklistIds] = useState<number[]>([]);
  const [tag, setTag] = useState<NhTag | null>(null);
  const [queryDraft, setQueryDraft] = useState(view.kind === 'search' ? view.query : '');
  const [refreshNonce, setRefreshNonce] = useState(0);

  // ── Feed fetch ─────────────────────────────────────────────────────────
  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    let cancelled = false;
    setFeed((prev) => ({ ...prev, loading: true, error: false }));

    void (async () => {
      try {
        let items: NhGallerySummary[];
        let numPages = 1;
        if (view.kind === 'popular') {
          items = await desktop.api.getPopular();
        } else if (view.kind === 'latest') {
          const res = await desktop.api.getLatest(view.page);
          items = res.result;
          numPages = res.num_pages;
        } else if (view.kind === 'search') {
          const res = await desktop.api.search(view.query, view.sort, view.page);
          items = res.result;
          numPages = res.num_pages;
        } else {
          const res = await desktop.api.getTagged(view.tagId, view.sort, view.page);
          items = res.result;
          numPages = res.num_pages;
        }
        if (!cancelled) setFeed({ loading: false, error: false, items, numPages });
      } catch {
        if (!cancelled) setFeed((prev) => ({ ...prev, loading: false, error: true }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [view, refreshNonce]);

  // ── Account blacklist (feeds the filter engine) ────────────────────────
  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    let cancelled = false;
    void desktop.auth.getState().then((state) => {
      if (!cancelled) setBlacklistIds(state.accountBlacklistIds);
    });
    const off = desktop.on.authChanged((state) => setBlacklistIds(state.accountBlacklistIds));
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  // ── Tag name for the tag view ──────────────────────────────────────────
  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop || view.kind !== 'tag') {
      setTag(null);
      return;
    }
    let cancelled = false;
    void desktop.api.getTagsByIds([view.tagId]).then((tags) => {
      if (!cancelled) setTag(tags[0] ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [view]);

  // ── Hard filtering, applied visibly ────────────────────────────────────
  const filtered = useMemo(() => {
    if (!settings) return { visible: feed.items, hiddenCount: 0 };
    return filterGalleries(feed.items, settings.filters, blacklistIds);
  }, [feed.items, settings, blacklistIds]);

  const commitSearch = useCallback(() => {
    navigate({
      name: 'browse',
      view: { kind: 'search', query: queryDraft.trim(), sort: 'date', page: 1 },
    });
  }, [queryDraft]);

  const gotoSort = useCallback(
    (sort: NhSortOrder) => {
      if (view.kind === 'search') {
        navigate({ name: 'browse', view: { kind: 'search', query: view.query, sort, page: 1 } });
      } else if (view.kind === 'tag') {
        navigate({ name: 'browse', view: { kind: 'tag', tagId: view.tagId, sort, page: 1 } });
      }
    },
    [view]
  );

  const gotoPage = useCallback(
    (page: number) => {
      if (view.kind === 'latest') {
        navigate({ name: 'browse', view: { kind: 'latest', page } });
      } else if (view.kind === 'search') {
        navigate({ name: 'browse', view: { ...view, page } });
      } else if (view.kind === 'tag') {
        navigate({ name: 'browse', view: { ...view, page } });
      }
    },
    [view]
  );

  const sortValue = view.kind === 'search' || view.kind === 'tag' ? view.sort : 'date';
  const currentPage = view.kind === 'popular' ? 1 : view.page;

  return (
    <section className={styles.page}>
      <h1 className={styles.pageTitle}>{t(VIEW_TITLES[view.kind])}</h1>

      <div className={styles.controls}>
        <input
          className={styles.searchInput}
          value={queryDraft}
          placeholder={t('browse.searchPlaceholder')}
          onChange={(event) => setQueryDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commitSearch();
          }}
        />

        {view.kind === 'search' || view.kind === 'tag' ? (
          <select
            className={styles.select}
            value={sortValue}
            onChange={(event) => gotoSort(event.target.value as NhSortOrder)}
          >
            {(Object.keys(SORT_KEYS) as NhSortOrder[]).map((value) => (
              <option key={value} value={value}>
                {t(SORT_KEYS[value])}
              </option>
            ))}
          </select>
        ) : null}

        {view.kind === 'tag' && tag ? (
          <TagChip
            tag={tag}
            state={settings ? tagChipState(settings.filters, tag.id) : 'off'}
            hint={t('settings.filters.hint')}
            stateFilter={t('settings.filters.stateFilter')}
            stateBlock={t('settings.filters.stateBlock')}
            onCycle={() => {
              if (!settings || !window.desktop) return;
              // App listens to settingsChanged, so this refreshes everywhere.
              void window.desktop.settings.update({
                filters: cycleTagChip(settings.filters, tag),
              });
            }}
          />
        ) : null}
      </div>

      {feed.loading ? (
        <p className={styles.notice}>{t('browse.loading')}</p>
      ) : feed.error ? (
        <p className={styles.notice}>
          {t('browse.error')}{' '}
          <button type="button" className={styles.retry} onClick={() => setRefreshNonce((n) => n + 1)}>
            {t('browse.retry')}
          </button>
        </p>
      ) : (
        <>
          {filtered.hiddenCount > 0 ? (
            <p className={styles.hidden}>
              {t('browse.hiddenByFilters', { count: filtered.hiddenCount })}
            </p>
          ) : null}

          {filtered.visible.length === 0 ? (
            <p className={styles.notice}>{t('browse.body')}</p>
          ) : (
            <ul className={styles.grid}>
              {filtered.visible.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={styles.card}
                    onClick={() => navigate({ name: 'gallery', galleryId: item.id })}
                  >
                    <img
                      className={settings?.sfwBlur ? styles.coverBlur : styles.cover}
                      src={item.thumbnailUrl}
                      alt=""
                      loading="lazy"
                    />
                    <span className={styles.cardTitle}>
                      {item.english_title || item.japanese_title || `#${item.id}`}
                    </span>
                    <span className={styles.cardMeta}>
                      {t('library.pageCount', { count: item.num_pages })}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {feed.numPages > 1 ? (
            <nav className={styles.pagination} aria-label={t('browse.sort')}>
              <button
                type="button"
                className={styles.retry}
                disabled={currentPage <= 1}
                onClick={() => gotoPage(currentPage - 1)}
              >
                {t('browse.prev')}
              </button>
              <span className={styles.pageIndicator}>{currentPage} / {feed.numPages}</span>
              <button
                type="button"
                className={styles.retry}
                disabled={currentPage >= feed.numPages}
                onClick={() => gotoPage(currentPage + 1)}
              >
                {t('browse.next')}
              </button>
            </nav>
          ) : null}
        </>
      )}
    </section>
  );
}

/**
 * The org-standard tag chip: click cycles filter → block → off. Used wherever
 * tags appear; this is the tag-view header instance.
 */
function TagChip({
  tag,
  state,
  hint,
  stateFilter,
  stateBlock,
  onCycle,
}: {
  tag: NhTag;
  state: 'filter' | 'block' | 'off';
  hint: string;
  stateFilter: string;
  stateBlock: string;
  onCycle: () => void;
}) {
  return (
    <button
      type="button"
      className={`${styles.chip} ${state === 'filter' ? styles.chipFilter : ''} ${
        state === 'block' ? styles.chipBlock : ''
      } ${state === 'off' ? styles.chipOff : ''}`}
      title={hint}
      onClick={onCycle}
    >
      {tag.name}
      <small>
        {state === 'filter' ? stateFilter : state === 'block' ? stateBlock : ''}
      </small>
    </button>
  );
}

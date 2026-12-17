import { useCallback, useEffect, useMemo, useState } from 'react';
import { Dices } from 'lucide-react';
import type { AppSettings, NhGallerySummary, NhSortOrder, NhTag } from '@shared/types';
import { DEFAULT_FILTER_SETTINGS, buildSearchQuery, filterGalleries } from '@shared/filterEngine';
import { pickRandomGallery } from '../app/randomGallery';
import { collectVisiblePage } from '../app/feedPaging';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n';
import { applyTagSuggestion, lastWordOf } from '../app/tagQuery';
import { navigate } from '../app/useRoute';
import type { BrowseView } from '../app/route';
import { parseDeepLink } from '@shared/deepLink';
import { navigateForDeepLink } from '../app/deepLinkNav';
import styles from './browse.module.scss';
import { TagChip } from './TagChip';
import { GalleryCard } from '../components/GalleryCard';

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
  /** Hidden count across all backfilled server pages (pre-filtered feeds). */
  hiddenCount?: number;
}

const EMPTY_FEED: FeedState = { loading: true, error: false, items: [], numPages: 1 };

export function BrowsePage({ view, settings }: BrowsePageProps) {
  const { t } = useI18n();
  const [feed, setFeed] = useState<FeedState>(EMPTY_FEED);
  const [blacklistIds, setBlacklistIds] = useState<number[]>([]);
  const [tag, setTag] = useState<NhTag | null>(null);
  const [queryDraft, setQueryDraft] = useState(view.kind === 'search' ? view.query : '');
  const [suggestions, setSuggestions] = useState<NhTag[]>([]);
  const [listOpen, setListOpen] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  // Display count: exactly 3 rows of the fixed 7-across grid (same
  // card size as Discover Latest), backfilled so every slot is filled.
  const targetCount = 21;

  // ── Feed fetch ─────────────────────────────────────────────────────────
  // Server-side query shaping: the route keeps the raw user query (for
  // display/editing), the request carries the shaped form (language +
  // required/excluded tag clauses) so result pages stay dense. The
  // shaped string is the effect dependency, so unrelated settings
  // changes don't refetch, but filter changes do re-shape.
  const shapedQuery = useMemo(() => {
    if (view.kind !== 'search') return '';
    return settings ? buildSearchQuery(view.query, settings.filters) : view.query;
  }, [view, settings]);

  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    let cancelled = false;
    setFeed((prev) => ({ ...prev, loading: true, error: false }));

    void (async () => {
      try {
        let items: NhGallerySummary[];
        let numPages = 1;
        let hiddenCount: number | undefined;
        if (view.kind === 'popular') {
          items = await desktop.api.getPopular();
        } else {
          // Backfill: keep fetching server pages until filtering leaves
          // a full page (bounded; mostly cache hits).
          const fetchPage = (page: number) =>
            view.kind === 'latest'
              ? desktop.api.getLatest(page)
              : view.kind === 'search'
                ? desktop.api.search(shapedQuery, view.sort, page)
                : desktop.api.getTagged(view.tagId, view.sort, page);
          const collected = await collectVisiblePage({
            startPage: view.page,
            fetchPage,
            filters: settings?.filters ?? DEFAULT_FILTER_SETTINGS,
            accountBlacklistIds: blacklistIds,
            targetCount,
          });
          items = collected.visible;
          numPages = collected.numPages;
          hiddenCount = collected.hiddenCount;
        }
        if (!cancelled) setFeed({ loading: false, error: false, items, numPages, hiddenCount });
      } catch {
        if (!cancelled) setFeed((prev) => ({ ...prev, loading: false, error: true }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [view, shapedQuery, refreshNonce, settings, blacklistIds, targetCount]);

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
    // Backfilled feeds arrive pre-filtered with their consumed hidden count.
    if (feed.hiddenCount !== undefined) {
      return { visible: feed.items, hiddenCount: feed.hiddenCount };
    }
    if (!settings) return { visible: feed.items, hiddenCount: 0 };
    return filterGalleries(feed.items, settings.filters, blacklistIds);
  }, [feed.items, feed.hiddenCount, settings, blacklistIds]);

  // Last-word tag autocomplete: debounced, min 2 chars, through the
  // cached autocomplete endpoint (never per-keystroke network spam).
  useEffect(() => {
    const desktop = window.desktop;
    const { text } = lastWordOf(queryDraft);
    if (!desktop || text.length < 2) {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void desktop.api
        .autocompleteTags(text, null, 10)
        .then((result) => {
          if (!cancelled) setSuggestions(result);
        })
        .catch(() => {
          if (!cancelled) setSuggestions([]);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [queryDraft]);

  // Random is an action (nhentai's random-gallery endpoint), not a
  // page — a button beside the search box, like on Discover, and
  // filter/blacklist-respecting (unlike the site itself).
  const openRandom = useCallback(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    void pickRandomGallery(desktop, settings?.filters ?? DEFAULT_FILTER_SETTINGS, blacklistIds)
      .then((gallery) => {
        // Opens the picked doujin straight into the reader.
        if (gallery) navigate({ name: 'reader', galleryId: gallery.id, page: 1, offline: false });
      })
      .catch(() => undefined);
  }, [settings, blacklistIds]);

  const commitSearch = useCallback(() => {
    const raw = queryDraft.trim();
    if (!raw) return;
    // Pasted nhentai.net / nhreader:// URLs open their target directly
    // (the behavior the retired titlebar search owned).
    if (parseDeepLink(raw)) {
      navigateForDeepLink(raw);
      return;
    }
    const codeMatch = raw.match(/^#?(\d{3,7})$/);
    if (codeMatch) {
      navigate({ name: 'gallery', galleryId: Number(codeMatch[1]) });
      return;
    }
    navigate({
      name: 'browse',
      view: { kind: 'search', query: raw, sort: 'date', page: 1 },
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
        <div className={styles.searchWrap}>
          <input
            className={styles.searchInput}
            data-testid="browse-search"
            value={queryDraft}
            placeholder={t('browse.searchPlaceholder')}
            onChange={(event) => {
              setQueryDraft(event.target.value);
              setListOpen(true);
            }}
            onFocus={() => setListOpen(true)}
            onBlur={() => setListOpen(false)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commitSearch();
              if (event.key === 'Escape') setListOpen(false);
            }}
          />
          {listOpen && suggestions.length > 0 ? (
            <ul className={styles.suggestionList} data-testid="browse-tag-suggestions">
              {suggestions.map((tag) => (
                <li key={tag.id}>
                  <button
                    type="button"
                    className={styles.suggestionItem}
                    data-testid={`browse-tag-suggestion-${tag.id}`}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      setQueryDraft((q) => applyTagSuggestion(q, tag));
                      setListOpen(false);
                    }}
                  >
                    <span>{tag.name}</span>
                    <small>{tag.type}</small>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <button
          type="button"
          className={styles.retry}
          data-testid="browse-random"
          onClick={openRandom}
        >
          <Dices size={14} aria-hidden="true" /> {t('nav.random')}
        </button>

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

        {view.kind === 'tag' && tag && settings ? (
          <TagChip
            tag={tag}
            filters={settings.filters}
            accountBlacklistIds={blacklistIds}
            onFilters={(filters) => {
              if (!window.desktop) return;
              // App listens to settingsChanged, so this refreshes everywhere.
              void window.desktop.settings.update({ filters });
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
          {filtered.visible.length === 0 ? (
            <p className={styles.notice}>{t('browse.body')}</p>
          ) : (
            <ul className={styles.grid}>
              {filtered.visible.map((item) => (
                <li key={item.id}>
                  <GalleryCard
                    gallery={item}
                    blur={settings?.sfwBlur ?? false}
                    onOpen={(galleryId) => navigate({ name: 'gallery', galleryId })}
                  />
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


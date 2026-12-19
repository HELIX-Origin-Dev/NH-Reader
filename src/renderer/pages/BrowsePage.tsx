import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dices } from 'lucide-react';
import type { AppSettings, NhGallerySummary, NhSortOrder, NhTag } from '@shared/types';
import { DEFAULT_FILTER_SETTINGS, buildSearchQuery, filterGalleries } from '@shared/filterEngine';
import { pickRandomGallery } from '../app/randomGallery';
import { buildFeedScopeKey } from '../app/feedPaging';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n';
import { applyTagSuggestion, lastWordOf } from '../app/tagQuery';
import { navigate } from '../app/useRoute';
import { useIsMobile } from '../app/useIsMobile';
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
  hasNext: boolean;
  /** Hidden count across all backfilled server pages (pre-filtered feeds). */
  hiddenCount?: number;
}

const EMPTY_FEED: FeedState = { loading: true, error: false, items: [], numPages: 1, hasNext: false };

export function BrowsePage({ view, settings }: BrowsePageProps) {
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const [feed, setFeed] = useState<FeedState>(EMPTY_FEED);
  const [blacklistIds, setBlacklistIds] = useState<number[]>([]);
  const [authLoaded, setAuthLoaded] = useState(false);
  const [tag, setTag] = useState<NhTag | null>(null);
  const [queryDraft, setQueryDraft] = useState(view.kind === 'search' ? view.query : '');
  const [suggestions, setSuggestions] = useState<NhTag[]>([]);
  const [listOpen, setListOpen] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const forceRefreshRef = useRef(false);
  // Desktop fixed org standard: strictly 4 rows × 8 doujins = 32 slots per page.
  // Served by the main-process Dual-Phase API Engine (BrowserAPIEngine + local
  // ID-slot filter engine + persistent disk cache) for zero duplicates and
  // minimal upstream calls.
  const pageSize = isMobile ? 8 : 32;

  // ── Account blacklist (feeds the filter engine) ────────────────────────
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
    const off = desktop.on.authChanged((state) => applyBlacklist(state.accountBlacklistIds));
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  // ── Feed fetch ─────────────────────────────────────────────────────────
  // Server-side query shaping: the route keeps the raw user query (for
  // display/editing), while the API request carries active language/tag
  // filter clauses. Filtered `latest` feeds also shape through `/search`
  // with `sort=date` so nhentai filters server-side instead of wasting calls.
  const filters = settings?.filters ?? DEFAULT_FILTER_SETTINGS;
  const shapedQuery = useMemo(() => {
    if (view.kind === 'search') return buildSearchQuery(view.query, filters);
    if (view.kind === 'latest') return buildSearchQuery('', filters);
    return '';
  }, [view, filters]);

  const feedKey =
    view.kind === 'popular'
      ? 'popular'
      : view.kind === 'latest'
        ? shapedQuery
          ? `latest-shaped:${shapedQuery}`
          : 'latest'
        : view.kind === 'search'
          ? `search:${shapedQuery}:${view.sort}`
          : `tag:${view.tagId}:${view.sort}`;
  const routePage = view.kind === 'popular' ? 1 : view.page;
  const scopeKey = useMemo(
    () => buildFeedScopeKey(feedKey, filters, blacklistIds, pageSize),
    [feedKey, filters, blacklistIds, pageSize]
  );

  // Keep latest mutable filter/blacklist/view values in refs so the fetch
  // effect only fires when `scopeKey`, `routePage`, `authLoaded`, or
  // explicit `refreshNonce` changes — never on unrelated settings edits.
  const latestArgsRef = useRef({ view, shapedQuery, filters, blacklistIds });
  latestArgsRef.current = { view, shapedQuery, filters, blacklistIds };

  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop || !authLoaded || !settings) return;
    let cancelled = false;
    setFeed((prev) => ({ ...prev, loading: true, error: false }));

    const { view: curView, filters: curFilters } = latestArgsRef.current;
    const forceRefresh = forceRefreshRef.current;
    forceRefreshRef.current = false;

    void (async () => {
      try {
        let items: NhGallerySummary[];
        let numPages = 1;
        let hasNext = false;
        let hiddenCount: number | undefined;
        if (curView.kind === 'popular') {
          items = (await desktop.api.getPopular()).slice(0, pageSize);
        } else {
          const pageRes = await desktop.api.getFeedPage({
            kind: curView.kind,
            query: curView.kind === 'search' ? curView.query : undefined,
            tagId: curView.kind === 'tag' ? curView.tagId : undefined,
            sort: curView.kind === 'search' || curView.kind === 'tag' ? curView.sort : 'date',
            page: routePage,
            pageSize,
            filters: curFilters,
            forceRefresh,
          });
          items = pageRes.items.slice(0, pageSize);
          numPages = pageRes.totalPages;
          hasNext = pageRes.hasNext;
          hiddenCount = pageRes.hiddenCount;
        }
        if (!cancelled) setFeed({ loading: false, error: false, items, numPages, hasNext, hiddenCount });
      } catch {
        if (!cancelled) setFeed((prev) => ({ ...prev, loading: false, error: true }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [scopeKey, routePage, pageSize, authLoaded, Boolean(settings), refreshNonce]);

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
    // Engine-served feeds arrive pre-filtered with their consumed hidden count.
    if (feed.hiddenCount !== undefined) {
      return { visible: feed.items.slice(0, pageSize), hiddenCount: feed.hiddenCount };
    }
    if (!settings) return { visible: feed.items.slice(0, pageSize), hiddenCount: 0 };
    const res = filterGalleries(feed.items, settings.filters, blacklistIds);
    return { visible: res.visible.slice(0, pageSize), hiddenCount: res.hiddenCount };
  }, [feed.items, feed.hiddenCount, settings, blacklistIds, pageSize]);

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
          <button
            type="button"
            className={styles.retry}
            onClick={() => {
              forceRefreshRef.current = true;
              setRefreshNonce((n) => n + 1);
            }}
          >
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

          {currentPage > 1 || feed.hasNext ? (
            <nav className={styles.pagination} aria-label={t('browse.sort')}>
              <button
                type="button"
                className={styles.retry}
                disabled={currentPage <= 1}
                onClick={() => gotoPage(currentPage - 1)}
              >
                {t('browse.prev')}
              </button>
              <span className={styles.pageIndicator}>
                {feed.hasNext ? t('gallery.pageNumber', { page: currentPage }) : `${currentPage} / ${currentPage}`}
              </span>
              <button
                type="button"
                className={styles.retry}
                disabled={!feed.hasNext}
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


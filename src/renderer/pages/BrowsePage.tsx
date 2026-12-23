import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Dices } from 'lucide-react';
import type { AppSettings, NhGallerySummary, NhSortOrder, NhTag, NhTagType } from '@shared/types';
import { DEFAULT_FILTER_SETTINGS, buildSearchQuery, filterGalleries } from '@shared/filterEngine';
import { pickRandomGallery } from '../app/randomGallery';
import { buildFeedScopeKey } from '../app/feedPaging';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n';
import { applyTagSuggestion, lastWordOf } from '../app/tagQuery';
import { navigate } from '../app/useRoute';
import { useSignedIn } from '../app/useSignedIn';
import { useGridColumns } from '../app/useGridColumns';
import { matchKeybind } from '../app/keybinds';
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

/** Search filter-category buttons (R34V browse-bar idea, NH types):
 *  each opens a dropdown whose autocomplete is scoped to that type;
 *  picking a suggestion appends its `type:"name"` clause and searches. */
const SEARCH_TYPES: Array<{ id: NhTagType; labelKey: MessageKey }> = [
  { id: 'tag', labelKey: 'browse.filterTags' },
  { id: 'artist', labelKey: 'browse.filterArtists' },
  { id: 'character', labelKey: 'browse.filterCharacters' },
  { id: 'parody', labelKey: 'browse.filterParodies' },
  { id: 'group', labelKey: 'browse.filterGroups' },
  { id: 'language', labelKey: 'browse.filterLanguages' },
  { id: 'category', labelKey: 'browse.filterCategories' },
];

/** Most-recent picked tags per filter category (user direction): the
 *  type dropdowns offer these as quick picks under the search box. */
const RECENT_FILTER_KEY = 'nh-recent-filter-tags';
type RecentFilterMap = Partial<Record<NhTagType, NhTag[]>>;
function loadRecentFilterTags(): RecentFilterMap {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(RECENT_FILTER_KEY) ?? '{}') as RecentFilterMap;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}
function recordRecentFilterTag(tag: NhTag): RecentFilterMap {
  const all = loadRecentFilterTags();
  const key = tag.type as NhTagType;
  const list = [tag, ...(all[key] ?? [])].filter(
    (t, i, arr) => arr.findIndex((x) => x.id === t.id) === i
  ).slice(0, 5);
  all[key] = list;
  try {
    window.localStorage.setItem(RECENT_FILTER_KEY, JSON.stringify(all));
  } catch {
    // Storage unavailable — recents just stay session-local.
  }
  return all;
}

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
  const signedIn = useSignedIn();
  const [feed, setFeed] = useState<FeedState>(EMPTY_FEED);
  const [blacklistIds, setBlacklistIds] = useState<number[]>([]);
  const [authLoaded, setAuthLoaded] = useState(false);
  const [tag, setTag] = useState<NhTag | null>(null);
  const [queryDraft, setQueryDraft] = useState(view.kind === 'search' ? view.query : '');
  const [suggestions, setSuggestions] = useState<NhTag[]>([]);
  // In-line ghost autocomplete (org standard): the completion renders
  // as ghost text continuing the user's own typed text inside the
  // input — never a popup list, never auto-applied. Desktop accepts
  // with Tab (arrows cycle candidates); tapping the ghost suffix
  // accepts on touch. Escape dismisses until the next keystroke.
  const [highlightedSuggestion, setHighlightedSuggestion] = useState(0);
  const [ghostDismissed, setGhostDismissed] = useState(false);
  const ghostTextRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    // Highlight the first suggestion that actually completes the typed
    // last word (server relevance order often leads with a non-prefix
    // match, which would hide the ghost entirely).
    const { text } = lastWordOf(queryDraft);
    const idx = text
      ? suggestions.findIndex((t) => t.name.toLowerCase().startsWith(text.toLowerCase()))
      : -1;
    setHighlightedSuggestion(idx >= 0 ? idx : 0);
    // Selection follows new result sets, not every keystroke render.
  }, [suggestions]);
  const acceptSuggestion = useCallback((tag: NhTag) => {
    setQueryDraft((q) => applyTagSuggestion(q, tag));
    setGhostDismissed(true);
  }, []);
  const highlightedTag = suggestions[Math.min(highlightedSuggestion, Math.max(0, suggestions.length - 1))];
  const ghostSuffix = (() => {
    if (ghostDismissed || !highlightedTag) return '';
    const { start, text: typed, negated } = lastWordOf(queryDraft);
    if (!typed || !highlightedTag.name.toLowerCase().startsWith(typed.toLowerCase())) return '';
    const completed = applyTagSuggestion(queryDraft, highlightedTag);
    return completed.slice(start + (negated ? 1 : 0) + typed.length);
  })();
  const [refreshNonce, setRefreshNonce] = useState(0);
  const forceRefreshRef = useRef(false);
  // Pagination renders into the shell footer's slot (shared container
  // with the dock) so the bars always join flush.
  const [paginationSlot, setPaginationSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setPaginationSlot(document.getElementById('pagination-slot'));
  }, []);
  // Dynamic page size by screen ratio: cols (by width/aspect tier) × 4 rows.
  // Desktop wide stays the org standard 8 × 4 = 32; smaller/taller shapes
  // scale down so pages always fill the screen. Served by the main-process
  // Dual-Phase API Engine for zero duplicates and minimal upstream calls.
  const { pageSize } = useGridColumns();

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
            slug: curView.kind === 'tag' ? curView.slug : undefined,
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

  // Filter-category dropdown (R34V BrowseFilters pattern): scoped
  // autocomplete inside a popover under the type buttons.
  const [openFilterType, setOpenFilterType] = useState<NhTagType | null>(null);
  const [filterQuery, setFilterQuery] = useState('');
  const [filterSuggestions, setFilterSuggestions] = useState<NhTag[]>([]);
  const [recentTags, setRecentTags] = useState<RecentFilterMap>(loadRecentFilterTags);
  const filterBarRef = useRef<HTMLDivElement | null>(null);
  const [sortOpen, setSortOpen] = useState(false);
  const sortWrapRef = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (!sortOpen) return;
    const onPointer = (e: MouseEvent) => {
      if (sortWrapRef.current && !sortWrapRef.current.contains(e.target as Node)) setSortOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSortOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [sortOpen]);
  useEffect(() => {
    if (!openFilterType) {
      setFilterSuggestions([]);
      setFilterQuery('');
      return;
    }
    const desktop = window.desktop;
    const text = filterQuery.trim();
    if (!desktop || text.length < 2) {
      setFilterSuggestions([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void desktop.api
        .autocompleteTags(text, openFilterType, 10)
        .then((result) => {
          if (!cancelled) setFilterSuggestions(result);
        })
        .catch(() => {
          if (!cancelled) setFilterSuggestions([]);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [filterQuery, openFilterType]);
  useEffect(() => {
    if (!openFilterType) return;
    const onPointer = (e: MouseEvent) => {
      if (filterBarRef.current && !filterBarRef.current.contains(e.target as Node)) {
        setOpenFilterType(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenFilterType(null);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [openFilterType]);

  // Random is an action (nhentai's random-gallery endpoint), not a
  // page — a button beside the search box, like on Discover, and
  // filter/blacklist-respecting (unlike the site itself).
  const openRandom = useCallback(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    void pickRandomGallery(desktop, settings?.filters ?? DEFAULT_FILTER_SETTINGS, blacklistIds)
      .then((gallery) => {
        // Lands on the doujin's info page so the user sees what was picked
        // (tags/pages) and chooses to read — Random no longer drops the
        // user straight into the reader unseen.
        if (gallery) navigate({ name: 'gallery', galleryId: gallery.id });
      })
      .catch(() => undefined);
  }, [settings, blacklistIds]);

  const commitSearch = useCallback(() => {
    setOpenFilterType(null);
    const raw = queryDraft.trim();
    if (!raw) {
      // Empty search + Enter: clear the draft clauses and reset the
      // search in place (stay on the Search tab, empty query).
      setQueryDraft('');
      navigate({
        name: 'browse',
        view: {
          kind: 'search',
          query: '',
          sort: view.kind === 'search' || view.kind === 'tag' ? view.sort : 'date',
          page: 1,
        },
      });
      return;
    }
    // Pasted nhentai.net URLs open their target directly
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

  const appendFilterClause = useCallback(
    (tag: NhTag, exclude = false) => {
      const typePrefix = tag.type && tag.type !== 'tag' ? tag.type : 'tag';
      const clean = tag.name.trim().replace(/"/g, '');
      const clause = `${exclude ? '-' : ''}${typePrefix}:${/\s/.test(clean) ? `"${clean}"` : clean}`;
      const base = queryDraft.trim();
      const next = base ? `${base} ${clause} ` : `${clause} `;
      setRecentTags(recordRecentFilterTag(tag));
      // Append only — searching waits for the user's own commit
      // (Enter in the main search box), never runs on pick.
      setQueryDraft(next);
      setFilterQuery('');
    },
    [queryDraft]
  );

  // Dropdown options: this category's recent picks first (filtered by
  // the panel query when typing), then fresh scoped suggestions.
  const panelRecents = openFilterType
    ? (recentTags[openFilterType] ?? []).filter(
        (t) => !filterQuery.trim() || t.name.toLowerCase().includes(filterQuery.trim().toLowerCase())
      )
    : [];
  const panelOptions = [
    ...panelRecents,
    ...filterSuggestions.filter((s) => !panelRecents.some((r) => r.id === s.id)),
  ];

  // Shared ghost action runner for keyboard + gamepad (pad presses
  // arrive as app:keybind events scoped to this field when focused).
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const runGhostAction = (action: string) => {
    if (action === 'ghost.accept') {
      if (ghostSuffix && highlightedTag) acceptSuggestion(highlightedTag);
    } else if (action === 'ghost.cycleNext' && suggestions.length > 0) {
      setGhostDismissed(false);
      setHighlightedSuggestion((i) => (i + 1) % suggestions.length);
    } else if (action === 'ghost.cyclePrev' && suggestions.length > 0) {
      setGhostDismissed(false);
      setHighlightedSuggestion((i) => (i - 1 + suggestions.length) % suggestions.length);
    } else if (action === 'ghost.confirm') {
      commitSearch();
    } else if (action === 'ghost.dismiss') {
      setGhostDismissed(true);
    }
  };
  const ghostActionRef = useRef(runGhostAction);
  ghostActionRef.current = runGhostAction;
  useEffect(() => {
    const onPad = (e: Event) => {
      if (document.activeElement !== searchInputRef.current) return;
      const detail = (e as CustomEvent<{ id: string; scope: string }>).detail;
      if (detail?.scope === 'ghost') ghostActionRef.current(detail.id);
    };
    window.addEventListener('app:keybind', onPad);
    return () => window.removeEventListener('app:keybind', onPad);
  }, []);

  const gotoSort = useCallback(
    (sort: NhSortOrder) => {
      if (view.kind === 'search') {
        navigate({ name: 'browse', view: { kind: 'search', query: view.query, sort, page: 1 } });
      } else if (view.kind === 'tag') {
        navigate({ name: 'browse', view: { kind: 'tag', tagId: view.tagId, slug: view.slug, sort, page: 1 } });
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
      {/* R34V-pattern top bar: search box left-aligned with the filter
          buttons next to it (no page heading — the top sub-tabs already
          name the view), Random + sort after them. */}
      <header className={styles.browseHeader}>
        <div className={styles.controls}>
        <div className={styles.searchWrap}>
          <div className={styles.ghostField}>
            <div className={styles.ghostText} ref={ghostTextRef}>
              <span className={styles.ghostTyped} aria-hidden="true">
                {queryDraft}
              </span>
              {ghostSuffix ? (
                <button
                  type="button"
                  className={styles.ghostSuffix}
                  data-testid="browse-ghost-suffix"
                  aria-label={highlightedTag?.name}
                  tabIndex={-1}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    if (highlightedTag) acceptSuggestion(highlightedTag);
                  }}
                >
                  {ghostSuffix}
                </button>
              ) : null}
            </div>
            <input
              ref={searchInputRef}
              data-keybind-scope="ghost"
              className={styles.searchInput}
              data-testid="browse-search"
              value={queryDraft}
              placeholder={t('browse.searchPlaceholder')}
              onChange={(event) => {
                setQueryDraft(event.target.value);
                setGhostDismissed(false);
              }}
              onFocus={() => setGhostDismissed(false)}
              onBlur={() => setGhostDismissed(true)}
              onScroll={(event) => {
                if (ghostTextRef.current) ghostTextRef.current.scrollLeft = event.currentTarget.scrollLeft;
              }}
              onKeyDown={(event) => {
                // Keybinding engine (ghost scope): Tab is ALWAYS trapped
                // in this field (never focus-cycles) and only accepts
                // when accept is bound to it and a completion is visible.
                const action = matchKeybind(event, 'ghost');
                if (event.key === 'Tab') {
                  event.preventDefault();
                  if (action === 'ghost.accept') ghostActionRef.current(action);
                } else if (action) {
                  event.preventDefault();
                  ghostActionRef.current(action);
                }
              }}
            />
          </div>
        </div>

        <div className={styles.filterTypeRow} role="group" aria-label={t('browse.filterTypes')} ref={filterBarRef}>
          {SEARCH_TYPES.map((opt) => {
            const isOpen = openFilterType === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                className={styles.filterTypeBtn}
                data-active={isOpen}
                aria-expanded={openFilterType === opt.id}
                aria-haspopup="dialog"
                data-testid={`browse-filter-type-${opt.id}`}
                onClick={() => {
                  setOpenFilterType((cur) => (cur === opt.id ? null : opt.id));
                  setFilterQuery('');
                }}
              >
                {t(opt.labelKey)}
              </button>
            );
          })}
          {openFilterType ? (
            <div className={styles.filterPopover} role="dialog" aria-label={t('browse.filterTypes')} data-testid="browse-filter-panel">
              <input
                type="search"
                className={styles.filterPanelInput}
                data-testid="browse-filter-input"
                value={filterQuery}
                placeholder={t('browse.searchPlaceholder')}
                aria-label={t('browse.searchPlaceholder')}
                autoFocus
                onChange={(e) => setFilterQuery(e.target.value)}
                onKeyDown={(e) => {
                  // Enter commits the whole search (never auto-searches
                  // on pick; picks only append clauses to the draft).
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    setOpenFilterType(null);
                    commitSearch();
                  }
                }}
              />
              <div className={styles.filterOptionList}>
                {panelOptions.map((item) => (
                  <div key={item.id} className={styles.filterOptionRow}>
                    <button
                      type="button"
                      className={styles.filterOption}
                      onClick={() => appendFilterClause(item)}
                    >
                      <span>{item.name}</span>
                      <span className={styles.filterOptionCount}>{(item.count ?? 0).toLocaleString()}</span>
                    </button>
                    <button
                      type="button"
                      className={styles.filterSignBtn}
                      aria-label={t('browse.includeTerm')}
                      data-testid={`browse-filter-include-${item.id}`}
                      onClick={() => appendFilterClause(item)}
                    >
                      +
                    </button>
                    <button
                      type="button"
                      className={styles.filterSignBtn}
                      aria-label={t('browse.excludeTerm')}
                      data-testid={`browse-filter-exclude-${item.id}`}
                      onClick={() => appendFilterClause(item, true)}
                    >
                      −
                    </button>
                  </div>
                ))}
                {filterQuery.trim().length >= 2 && panelOptions.length === 0 ? (
                  <p className={styles.filterEmpty}>{t('browse.body')}</p>
                ) : null}
              </div>
            </div>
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
          <span className={styles.sortWrap} ref={sortWrapRef}>
            <button
              type="button"
              className={styles.filterTypeBtn}
              data-testid="browse-sort"
              aria-expanded={sortOpen}
              aria-haspopup="dialog"
              onClick={() => setSortOpen((cur) => !cur)}
            >
              {t(SORT_KEYS[sortValue])} <ChevronDown size={13} aria-hidden="true" />
            </button>
            {sortOpen ? (
              <div className={`${styles.filterPopover} ${styles.sortPopover}`} role="dialog" aria-label={t('browse.sortDate')} data-testid="browse-sort-panel">
                {(Object.keys(SORT_KEYS) as NhSortOrder[]).map((value) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={value === sortValue}
                    className={styles.filterOption}
                    onClick={() => {
                      gotoSort(value);
                      setSortOpen(false);
                    }}
                  >
                    <span>{t(SORT_KEYS[value])}</span>
                    {value === sortValue ? <Check size={13} aria-hidden="true" /> : null}
                  </button>
                ))}
              </div>
            ) : null}
          </span>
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
      </header>

      {feed.loading ? (
        <>
          <p className="visually-hidden" aria-live="polite">
            {t('browse.loading')}
          </p>
          <ul className={styles.skeletonGrid} aria-hidden="true">
            {Array.from({ length: pageSize }).map((_, i) => (
              <li key={i} className={styles.skeletonCard} />
            ))}
          </ul>
        </>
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
                    locked={signedIn === false}
                    onOpen={(galleryId) => navigate({ name: 'gallery', galleryId })}
                  />
                </li>
              ))}
            </ul>
          )}

          {paginationSlot && (currentPage > 1 || feed.hasNext)
            ? createPortal(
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
                </nav>,
                paginationSlot
              )
            : null}
        </>
      )}
    </section>
  );
}


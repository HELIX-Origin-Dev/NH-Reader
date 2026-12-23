import { useEffect, useState } from 'react';
import type { FilterSettings, NhTag, NhTagType } from '@shared/types';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n';
import { Panel } from './formAtoms';
import { TagChip, TagSignButtons } from './TagChip';
import styles from './settings.module.scss';

/**
 * Browse nhentai's tag taxonomy by type — the per-type pages the source
 * site exposes (`/tags`, `/artists`, `/characters`, …) — with type pills,
 * a popular/name sort toggle and paged chips. This is browsing, not a
 * searchable global list; the API returns a fixed page size (50) and a
 * short page means the end.
 *
 * Locked to one chip mode by the caller:
 *  - `filter` — org cycle over the local filter rules; blacklisted
 *    tags grey out (unselectable until un-blacklisted).
 *  - `blacklist` — binary toggle over the blacklist proper, hosted by
 *    the blacklist child window.
 */
const TAG_TYPES: NhTagType[] = ['tag', 'artist', 'group', 'parody', 'character', 'language', 'category'];

const TYPE_KEYS: Record<NhTagType, MessageKey> = {
  tag: 'tags.tag',
  artist: 'tags.artist',
  group: 'tags.group',
  parody: 'tags.parody',
  character: 'tags.character',
  language: 'tags.language',
  category: 'tags.category',
};

type TagSort = 'popular' | 'name';

export function TagBrowser({
  filters,
  onCycle,
  accountBlacklistIds,
  mode,
  className,
}: {
  filters: FilterSettings;
  onCycle: (next: FilterSettings) => void;
  accountBlacklistIds: number[];
  mode: 'filter' | 'blacklist';
  className?: string;
}) {
  const { t } = useI18n();
  const [type, setType] = useState<NhTagType>('tag');
  const [sort, setSort] = useState<TagSort>('popular');
  const [page, setPage] = useState(1);
  const [tags, setTags] = useState<NhTag[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  // Search narrows the choices inside this browser (scoped to the
  // selected type) via the cached autocomplete endpoint — debounced
  // and min-length-gated so typing never hammers the API.
  const [search, setSearch] = useState('');
  const [searchTags, setSearchTags] = useState<NhTag[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const query = search.trim();
  const searching = query.length >= 2;

  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    let cancelled = false;
    setLoading(true);
    setError(false);
    void desktop.api
      .getTagsByType(type, sort, page)
      .then((result) => {
        if (!cancelled) {
          setTags(result);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTags([]);
          setLoading(false);
          setError(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [type, sort, page]);

  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop || !searching) {
      setSearchTags([]);
      setSearchError(false);
      setSearchLoading(false);
      return;
    }
    let cancelled = false;
    setSearchLoading(true);
    const timer = setTimeout(() => {
      void desktop.api
        .autocompleteTags(query, type, 50)
        .then((result) => {
          if (!cancelled) {
            setSearchTags(result);
            setSearchLoading(false);
            setSearchError(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setSearchTags([]);
            setSearchLoading(false);
            setSearchError(true);
          }
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, searching, type]);

  const pickType = (next: NhTagType) => {
    setType(next);
    setPage(1);
  };
  const pickSort = (next: TagSort) => {
    setSort(next);
    setPage(1);
  };

  const shownTags = searching ? searchTags : tags;
  const shownLoading = searching ? searchLoading : loading;
  const shownError = searching ? searchError : error;

  return (
    <Panel title={t('filters.browseTags')} className={className}>
      {/* Top tabs — one per type/category, mirroring the Discover
          subnav segmented bar (user direction). */}
      <div className={styles.topTabs} role="tablist" aria-label={t('filters.browseTags')}>
        {TAG_TYPES.map((tagType) => (
          <button
            key={tagType}
            type="button"
            role="tab"
            aria-selected={type === tagType}
            data-testid={`filters-type-${tagType}`}
            className={`${styles.topTabBtn} ${type === tagType ? styles.topTabBtnActive : ''}`}
            onClick={() => pickType(tagType)}
          >
            {t(TYPE_KEYS[tagType])}
          </button>
        ))}
      </div>

      <input
        className={styles.input}
        type="search"
        data-testid="tag-browser-search"
        aria-label={t('tags.searchPlaceholder')}
        placeholder={t('tags.searchPlaceholder')}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />

      <div className={styles.typePills}>
        <button
          type="button"
          data-testid="filters-sort-popular"
          className={`${styles.typePill} ${sort === 'popular' ? styles.typePillActive : ''}`}
          onClick={() => pickSort('popular')}
        >
          {t('browse.sortPopular')}
        </button>
        <button
          type="button"
          data-testid="filters-sort-name"
          className={`${styles.typePill} ${sort === 'name' ? styles.typePillActive : ''}`}
          onClick={() => pickSort('name')}
        >
          {t('tags.sortName')}
        </button>
      </div>

      {shownLoading ? (
        <p className={styles.hint}>{t('browse.loading')}</p>
      ) : shownError ? (
        <p className={styles.hint}>{t('browse.error')}</p>
      ) : searching && shownTags.length === 0 ? (
        <p className={styles.hint}>{t('tags.searchNoResults')}</p>
      ) : (
        <div className={styles.tagGrid} data-testid="tag-browser-grid">
          {shownTags.map((tag) => (
            <div key={tag.id} className={styles.tagRow}>
              <TagChip
                tag={tag}
                filters={filters}
                accountBlacklistIds={accountBlacklistIds}
                mode={mode}
                onFilters={onCycle}
                count={tag.count}
                testId={`tag-chip-${tag.id}`}
              />
              <TagSignButtons
                tag={tag}
                filters={filters}
                accountBlacklistIds={accountBlacklistIds}
                mode={mode}
                onFilters={onCycle}
              />
            </div>
          ))}
        </div>
      )}

      {searching ? null : (
        <div className={styles.pagerRow}>
          <button
            type="button"
            data-testid="tag-browser-prev"
            className={styles.secondaryButton}
            disabled={page <= 1 || loading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            {t('browse.prev')}
          </button>
          <span className={styles.pagerIndicator}>{page}</span>
          <button
            type="button"
            data-testid="tag-browser-next"
            className={styles.secondaryButton}
            disabled={loading || tags.length < 120}
            onClick={() => setPage((p) => p + 1)}
          >
            {t('browse.next')}
          </button>
        </div>
      )}
    </Panel>
  );
}

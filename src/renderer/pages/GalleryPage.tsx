import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { filterGalleries } from '@shared/filterEngine';
import type {
  AppSettings,
  CustomCollection,
  DownloadFormat,
  DownloadProgress,
  DownloadStatus,
  LibraryState,
  NhGalleryDetail,
  NhGallerySummary,
  NhTag,
  NhTagType,
  ReadingHistoryItem,
} from '@shared/types';
import { Check, Clock, Heart, Plus } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n';
import { navigate } from '../app/useRoute';
import { useGridColumns } from '../app/useGridColumns';
import { TagChip } from './TagChip';
import { GalleryCard } from '../components/GalleryCard';
import { MirrorImage } from '../components/MirrorImage';
import styles from './gallery.module.scss';

/**
 * Gallery detail — cover, metadata, tag chips and the download action.
 * (No comments section: this is a reader, and comments have no reader value.)
 *
 * Tag chips follow the org-standard cycle (filter → block → off) and are
 * grouped by tag type like the site. The download action tracks the live
 * download state for this gallery (queued → done) through the download
 * events, and offers offline reading once a record exists.
 */
interface GalleryPageProps {
  galleryId: number;
  settings: AppSettings | null;
}

const GROUP_ORDER: NhTagType[] = [
  'artist',
  'group',
  'parody',
  'character',
  'tag',
  'language',
  'category',
];

const GROUP_KEYS: Record<NhTagType, MessageKey> = {
  artist: 'tags.artist',
  group: 'tags.group',
  parody: 'tags.parody',
  character: 'tags.character',
  tag: 'tags.tag',
  language: 'tags.language',
  category: 'tags.category',
};

const STATUS_KEYS: Record<DownloadStatus, MessageKey> = {
  queued: 'library.downloads.status.queued',
  downloading: 'library.downloads.status.downloading',
  retrying: 'library.downloads.status.retrying',
  packing: 'library.downloads.status.packing',
  completed: 'library.downloads.status.completed',
  error: 'library.downloads.status.error',
  cancelled: 'library.downloads.status.cancelled',
};

const PREVIEW_PAGE_LIMIT = 24;

export function GalleryPage({ galleryId, settings }: GalleryPageProps) {
  const { t, locale } = useI18n();
  const [gallery, setGallery] = useState<NhGalleryDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [progress, setProgress] = useState<DownloadProgress | null>(null);
  const [downloaded, setDownloaded] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [blacklistIds, setBlacklistIds] = useState<number[]>([]);
  const [localFavourite, setLocalFavourite] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [accountFavourite, setAccountFavourite] = useState(false);
  const [collections, setCollections] = useState<CustomCollection[]>([]);
  const [historyItem, setHistoryItem] = useState<ReadingHistoryItem | null>(null);
  const [related, setRelated] = useState<NhGallerySummary[]>([]);
  // Related-grid pagination: same dynamic device cap as Browse/Library
  // (cols × 4 rows via the shared hook), bottom-bar right slot.
  const { pageSize: relatedPageSize } = useGridColumns();
  const [relatedPage, setRelatedPage] = useState(1);
  const [paginationSlot, setPaginationSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setPaginationSlot(document.getElementById('pagination-slot'));
  }, []);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState('');
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const addMenuRef = useRef<HTMLDivElement | null>(null);

  // ── Account state (blacklist ids for chips + favourite toggle) ───────
  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    let cancelled = false;
    const apply = (state: Awaited<ReturnType<typeof desktop.auth.getState>>) => {
      setBlacklistIds(state.accountBlacklistIds);
      setAuthenticated(state.isAuthenticated);
    };
    void desktop.auth.getState().then((state) => {
      if (!cancelled) apply(state);
    });
    const off = desktop.on.authChanged(apply);
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  // ── Gallery ─────────────────────────────────────────────────────────────
  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    let cancelled = false;
    setLoading(true);
    setError(false);

    setPreviewExpanded(false);
    setRelated([]);
    setRelatedPage(1);
    void desktop.api
      .getGallery(galleryId)
      .then((detail) => {
        if (!cancelled) {
          setGallery(detail);
          setAccountFavourite(detail.is_favorited ?? false);
          setLoading(false);
          void desktop.api
            .getRelated(galleryId)
            .then((items) => {
              if (!cancelled) setRelated(items);
            })
            .catch(() => {
              if (!cancelled) setRelated([]);
            });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError(true);
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [galleryId, retryNonce]);

  // ── Library + download state for this gallery ─────────────────────────
  const applyLibrary = useCallback(
    (library: LibraryState) => {
      setDownloaded(library.downloads.some((d) => d.galleryId === galleryId));
      setLocalFavourite(library.localFavorites.some((f) => f.galleryId === galleryId));
      setCollections(library.collections);
      setHistoryItem(library.history.find((h) => h.galleryId === galleryId) ?? null);
    },
    [galleryId]
  );

  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    let cancelled = false;

    void desktop.downloads.getActive().then((active) => {
      if (!cancelled) {
        setProgress(active.find((p) => p.galleryId === galleryId) ?? null);
      }
    });
    void desktop.library.get().then((library) => {
      if (!cancelled) applyLibrary(library);
    });

    const offProgress = desktop.on.downloadProgress((p) => {
      if (p.galleryId === galleryId) setProgress(p);
    });
    const offLibrary = desktop.on.libraryChanged(applyLibrary);

    return () => {
      cancelled = true;
      offProgress();
      offLibrary();
    };
  }, [galleryId, applyLibrary]);

  const libraryItem = useCallback(() => {
    if (!gallery) return null;
    return {
      galleryId: gallery.id,
      title:
        gallery.title.english || gallery.title.japanese || gallery.title.pretty || `#${gallery.id}`,
      thumbnailUrl: gallery.thumbnailUrl ?? gallery.thumbnail.path,
      numPages: gallery.num_pages,
    };
  }, [gallery]);

  const toggleLocalFavourite = useCallback(() => {
    const item = libraryItem();
    if (!item) return;
    void window.desktop?.library.toggleLocalFavorite(item).then(applyLibrary);
  }, [libraryItem, applyLibrary]);

  // ONE favourite state (app-wide no local/account separation): a
  // gallery is favourited when it is in the local library OR on the
  // account. Toggling off an account-only favourite records a removal
  // tombstone (sync pushes it later) instead of adding it locally.
  const favourite = localFavourite || accountFavourite;
  const toggleFavourite = useCallback(() => {
    const item = libraryItem();
    if (!item) return;
    const desktop = window.desktop;
    if (!desktop) return;
    if (favourite && !localFavourite) {
      setAccountFavourite(false);
      void desktop.library.recordFavouriteRemoval(galleryId).then(applyLibrary);
      return;
    }
    toggleLocalFavourite();
  }, [favourite, localFavourite, galleryId, libraryItem, applyLibrary, toggleLocalFavourite]);

  // Read Later is a find-or-create builtin collection (local-only; the
  // explicit two-way Sync in Settings → Account is the ONLY path by
  // which local changes reach the account — no immediate API writes).
  const readLaterName = t('gallery.readLater');
  const readLaterCollection = collections.find((c) => c.name === readLaterName);
  const readLaterMember = readLaterCollection?.galleryIds.includes(galleryId) ?? false;

  useEffect(() => {
    if (!addMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(event.target as Node)) {
        setAddMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAddMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [addMenuOpen]);

  const toggleCollectionItem = useCallback(
    (collectionId: string) => {
      const item = libraryItem();
      if (!item) return;
      void window.desktop?.library.toggleCollectionItem(collectionId, item).then(applyLibrary);
    },
    [libraryItem, applyLibrary]
  );

  const toggleReadLater = useCallback(async () => {
    const item = libraryItem();
    if (!item) return;
    if (readLaterCollection) {
      toggleCollectionItem(readLaterCollection.id);
      return;
    }
    const desktop = window.desktop;
    if (!desktop) return;
    const library = await desktop.library.createCollection(readLaterName);
    applyLibrary(library);
    const created = library.collections.find((c) => c.name === readLaterName);
    if (created) toggleCollectionItem(created.id);
  }, [libraryItem, readLaterCollection, readLaterName, applyLibrary, toggleCollectionItem]);

  const createCollectionAndAdd = useCallback(async () => {
    const desktop = window.desktop;
    const item = libraryItem();
    const name = newCollectionName.trim();
    if (!desktop || !item || !name) return;
    const library = await desktop.library.createCollection(name);
    applyLibrary(library);
    setNewCollectionName('');
    const created = library.collections.find((c) => c.name === name);
    if (created) toggleCollectionItem(created.id);
  }, [libraryItem, newCollectionName, applyLibrary, toggleCollectionItem]);

  const startDownload = useCallback(
    (format?: DownloadFormat) => {
      if (gallery) void window.desktop?.downloads.start(gallery, format);
    },
    [gallery]
  );

  const filteredRelated = useMemo(
    () =>
      settings ? filterGalleries(related, settings.filters, blacklistIds).visible : related,
    [related, settings, blacklistIds]
  );

  const relatedTotalPages = Math.max(1, Math.ceil(filteredRelated.length / relatedPageSize));
  const clampedRelatedPage = Math.min(relatedPage, relatedTotalPages);
  const pagedRelated = filteredRelated.slice(
    (clampedRelatedPage - 1) * relatedPageSize,
    clampedRelatedPage * relatedPageSize
  );

  const gotoRelatedPage = useCallback(
    (page: number) => {
      setRelatedPage(Math.max(1, page));
      document
        .getElementById('gallery-related-section')
        ?.scrollIntoView({ block: 'start' });
    },
    []
  );

  const tagGroups = groupTags(gallery?.tags ?? []);
  const uploaded = gallery
    ? new Date(gallery.upload_date * 1000).toLocaleDateString(locale)
    : '';

  return (
    <section className={styles.page}>
      {loading ? <p className={styles.notice}>{t('browse.loading')}</p> : null}
      {error ? (
        <p className={styles.notice}>
          {t('browse.error')}{' '}
          <button
            type="button"
            className={styles.action}
            onClick={() => setRetryNonce((n) => n + 1)}
          >
            {t('browse.retry')}
          </button>
        </p>
      ) : null}

      {gallery ? (
        <>
          <div className={styles.header}>
            <MirrorImage
              className={authenticated ? styles.cover : styles.coverLocked}
              src={gallery.coverUrl}
              relPath={gallery.cover.path}
              galleryId={gallery.id}
              kind="thumb"
              alt=""
            />

            <div className={styles.info}>
              <h1 className={styles.title}>
                {gallery.title.english || gallery.title.pretty}
              </h1>
              {gallery.title.japanese ? (
                <p className={styles.subtitle}>{gallery.title.japanese}</p>
              ) : null}

              <dl className={styles.meta}>
                <dt>{t('library.pageCount', { count: gallery.num_pages })}</dt>
                <dd>{t('gallery.favoritesCount', { count: gallery.num_favorites })}</dd>
                <dt>{t('gallery.uploaded')}</dt>
                <dd>{uploaded}</dd>
              </dl>

              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.primaryAction}
                  data-testid="gallery-read"
                  disabled={!authenticated}
                  title={authenticated ? undefined : t('gallery.signInRequired')}
                  onClick={() =>
                    navigate({
                      name: 'reader',
                      galleryId,
                      page: historyItem && historyItem.lastPage > 1 ? historyItem.lastPage : 1,
                      offline: downloaded,
                    })
                  }
                >
                  {historyItem && historyItem.lastPage > 1
                    ? t('gallery.continueAt', { page: historyItem.lastPage })
                    : t('gallery.read')}
                </button>

                {/* Unified + dropdown: local favourite, Read Later,
                    collections, inline create. Local-only — account sync
                    is explicit from Settings → Account (never per-click). */}
                <div className={styles.addMenu} ref={addMenuRef}>
                  <button
                    type="button"
                    className={styles.action}
                    data-testid="gallery-add"
                    aria-haspopup="menu"
                    aria-expanded={addMenuOpen}
                    onClick={() => setAddMenuOpen((open) => !open)}
                  >
                    <Plus size={14} aria-hidden="true" /> {t('gallery.addTo')}
                  </button>
                  {addMenuOpen ? (
                    <div className={styles.addMenuPanel} role="menu" aria-label={t('gallery.addTo')}>
                      <button
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={favourite}
                        className={styles.addMenuItem}
                        data-testid="gallery-favourite"
                        onClick={toggleFavourite}
                      >
                        <Heart size={14} aria-hidden="true" fill={favourite ? 'currentColor' : 'none'} />
                        {t('library.tab.favourites')}
                        {favourite ? <Check size={14} aria-hidden="true" className={styles.addMenuCheck} /> : null}
                      </button>
                      <button
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={readLaterMember}
                        className={styles.addMenuItem}
                        data-testid="gallery-read-later"
                        onClick={() => void toggleReadLater()}
                      >
                        <Clock size={14} aria-hidden="true" />
                        {t('gallery.readLater')}
                        {readLaterMember ? <Check size={14} aria-hidden="true" className={styles.addMenuCheck} /> : null}
                      </button>
                      {collections
                        .filter((collection) => collection.name !== readLaterName)
                        .map((collection) => {
                          const member = collection.galleryIds.includes(galleryId);
                          return (
                            <button
                              key={collection.id}
                              type="button"
                              role="menuitemcheckbox"
                              aria-checked={member}
                              className={styles.addMenuItem}
                              data-testid={`gallery-collection-${collection.id}`}
                              onClick={() => toggleCollectionItem(collection.id)}
                            >
                              {collection.name}
                              {member ? <Check size={14} aria-hidden="true" className={styles.addMenuCheck} /> : null}
                            </button>
                          );
                        })}
                      <div className={styles.addMenuDivider} />
                      <div className={styles.collectionCreate}>
                        <input
                          className={styles.collectionInput}
                          data-testid="gallery-collection-name"
                          value={newCollectionName}
                          placeholder={t('gallery.collectionNamePlaceholder')}
                          onChange={(event) => setNewCollectionName(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') void createCollectionAndAdd();
                          }}
                        />
                        <button
                          type="button"
                          className={styles.action}
                          data-testid="gallery-collection-create"
                          disabled={!newCollectionName.trim()}
                          onClick={() => void createCollectionAndAdd()}
                        >
                          {t('gallery.createCollection')}
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>

                {downloaded ? (
                  <>
                    <span className={styles.state}>{t('gallery.downloaded')}</span>
                    <button
                      type="button"
                      className={styles.action}
                      disabled={!authenticated}
                      title={authenticated ? undefined : t('gallery.signInRequired')}
                      onClick={() =>
                        navigate({ name: 'reader', galleryId, page: 1, offline: true })
                      }
                    >
                      {t('library.downloads.readOffline')}
                    </button>
                  </>
                ) : progress &&
                  (progress.status === 'queued' ||
                    progress.status === 'downloading' ||
                    progress.status === 'retrying' ||
                    progress.status === 'packing') ? (
                  <>
                    <span className={styles.state}>
                      {t('gallery.downloading')} {t(STATUS_KEYS[progress.status])}{' '}
                      {t('library.downloads.progress', {
                        done: progress.completedPages,
                        total: progress.totalPages,
                      })}
                    </span>
                    <button
                      type="button"
                      className={styles.action}
                      onClick={() => void window.desktop?.downloads.cancel(galleryId)}
                    >
                      {t('library.downloads.cancel')}
                    </button>
                  </>
                ) : progress && (progress.status === 'error' || progress.status === 'cancelled') ? (
                  <button
                    type="button"
                    className={styles.action}
                    onClick={() => void window.desktop?.downloads.retry(galleryId)}
                  >
                    {t('library.downloads.retry')}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className={styles.action}
                      data-testid="gallery-download-cbz"
                      onClick={() => startDownload('cbz')}
                    >
                      {t('gallery.downloadCbz')}
                    </button>
                    <button
                      type="button"
                      className={styles.action}
                      data-testid="gallery-download-folder"
                      onClick={() => startDownload('folder')}
                    >
                      {t('gallery.downloadFolder')}
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Tag groups — each chip cycles filter → block → off. */}
          <section className={styles.tags}>
            <h2 className={styles.sectionTitle}>{t('gallery.tags')}</h2>
            {tagGroups.map(([type, tags]) => (
              <div key={type} className={styles.tagGroup}>
                <span className={styles.tagGroupLabel}>
                  {GROUP_KEYS[type as NhTagType]
                    ? t(GROUP_KEYS[type as NhTagType])
                    : type}
                </span>
                <div className={styles.tagRow}>
                  {tags.map((tag) =>
                    settings ? (
                      <TagChip
                        key={tag.id}
                        tag={tag}
                        filters={settings.filters}
                        accountBlacklistIds={blacklistIds}
                        onFilters={(next) =>
                          void window.desktop?.settings.update({ filters: next })
                        }
                      />
                    ) : (
                      <span key={tag.id} className={styles.tagPlain}>
                        {tag.name}
                      </span>
                    )
                  )}
                </div>
              </div>
            ))}
          </section>

          {/* Pages preview — click through into the reader at that page. */}
          {gallery.pages.length > 0 ? (
            <section className={styles.preview}>
              <h2 className={styles.sectionTitle}>{t('gallery.pages')}</h2>
              <div className={styles.previewGrid} data-testid="gallery-pages-preview">
                {(previewExpanded ? gallery.pages : gallery.pages.slice(0, PREVIEW_PAGE_LIMIT)).map(
                  (page) => (
                    <button
                      key={page.number}
                      type="button"
                      className={styles.previewItem}
                      data-testid={`gallery-page-preview-${page.number}`}
                      disabled={!authenticated}
                      title={authenticated ? undefined : t('gallery.signInRequired')}
                      aria-label={t('gallery.pageNumber', { page: page.number })}
                      onClick={() =>
                        navigate({ name: 'reader', galleryId, page: page.number, offline: downloaded })
                      }
                    >
                      <MirrorImage
                        relPath={page.path}
                        galleryId={gallery.id}
                        kind="image"
                        alt=""
                        loading="lazy"
                      />
                      <span>{page.number}</span>
                    </button>
                  )
                )}
              </div>
              {!previewExpanded && gallery.pages.length > PREVIEW_PAGE_LIMIT ? (
                <button
                  type="button"
                  className={styles.action}
                  data-testid="gallery-pages-show-all"
                  onClick={() => setPreviewExpanded(true)}
                >
                  {t('gallery.showAllPages')}
                </button>
              ) : null}
            </section>
          ) : null}

          {/* Related galleries (filtered through active hard-filter/blacklist) */}
          {filteredRelated.length > 0 ? (
            <section className={styles.related} id="gallery-related-section">
              <h2 className={styles.sectionTitle}>{t('gallery.related')}</h2>
              <ul className={styles.relatedGrid} data-testid="gallery-related">
                {pagedRelated.map((item) => (
                  <li key={item.id}>
                    <GalleryCard
                      gallery={item}
                      locked={!authenticated}
                      onOpen={(relatedId) => navigate({ name: 'gallery', galleryId: relatedId })}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {paginationSlot && relatedTotalPages > 1
            ? createPortal(
                <nav className={`${styles.pagination} pad`} aria-label={t('gallery.related')}>
                  <button
                    type="button"
                    className={styles.action}
                    data-testid="gallery-related-prev"
                    disabled={clampedRelatedPage <= 1}
                    onClick={() => gotoRelatedPage(clampedRelatedPage - 1)}
                  >
                    {t('browse.prev')}
                  </button>
                  <span className={styles.pageIndicator}>
                    {clampedRelatedPage < relatedTotalPages
                      ? t('gallery.pageNumber', { page: clampedRelatedPage })
                      : `${clampedRelatedPage} / ${relatedTotalPages}`}
                  </span>
                  <button
                    type="button"
                    className={styles.action}
                    data-testid="gallery-related-next"
                    disabled={clampedRelatedPage >= relatedTotalPages}
                    onClick={() => gotoRelatedPage(clampedRelatedPage + 1)}
                  >
                    {t('browse.next')}
                  </button>
                </nav>,
                paginationSlot
              )
            : null}

        </>
      ) : null}
    </section>
  );
}

/** Group tags by type in the site's display order; unknown types trail. */
function groupTags(tags: NhTag[]): Array<[string, NhTag[]]> {
  const byType = new Map<string, NhTag[]>();
  for (const tag of tags) {
    const list = byType.get(tag.type) ?? [];
    list.push(tag);
    byType.set(tag.type, list);
  }
  const ordered: Array<[string, NhTag[]]> = [];
  for (const type of GROUP_ORDER) {
    const list = byType.get(type);
    if (list?.length) {
      ordered.push([type, list]);
      byType.delete(type);
    }
  }
  for (const [type, list] of byType) ordered.push([type, list]);
  return ordered;
}

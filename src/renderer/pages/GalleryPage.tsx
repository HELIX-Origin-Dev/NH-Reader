import { useCallback, useEffect, useMemo, useState } from 'react';
import { filterGalleries } from '@shared/filterEngine';
import type {
  AppSettings,
  CustomCollection,
  DownloadFormat,
  DownloadProgress,
  DownloadStatus,
  LibraryState,
  NhComment,
  NhGalleryDetail,
  NhGallerySummary,
  NhTag,
  NhTagType,
  ReadingHistoryItem,
} from '@shared/types';
import { Heart } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n';
import { navigate } from '../app/useRoute';
import { TagChip } from './TagChip';
import { GalleryCard } from '../components/GalleryCard';
import { MirrorImage } from '../components/MirrorImage';
import styles from './gallery.module.scss';

/**
 * Gallery detail — cover, metadata, tag chips, comments and the download
 * action.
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

const COMMENTS_PAGE_SIZE = 25;
const PREVIEW_PAGE_LIMIT = 24;

export function GalleryPage({ galleryId, settings }: GalleryPageProps) {
  const { t, locale } = useI18n();
  const [gallery, setGallery] = useState<NhGalleryDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [progress, setProgress] = useState<DownloadProgress | null>(null);
  const [downloaded, setDownloaded] = useState(false);
  const [comments, setComments] = useState<NhComment[]>([]);
  const [commentsPage, setCommentsPage] = useState(1);
  const [commentsRequested, setCommentsRequested] = useState(false);
  const [commentsError, setCommentsError] = useState(false);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [blacklistIds, setBlacklistIds] = useState<number[]>([]);
  const [localFavourite, setLocalFavourite] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [accountFavourite, setAccountFavourite] = useState(false);
  const [collections, setCollections] = useState<CustomCollection[]>([]);
  const [historyItem, setHistoryItem] = useState<ReadingHistoryItem | null>(null);
  const [related, setRelated] = useState<NhGallerySummary[]>([]);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState('');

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
    setComments([]);
    setCommentsPage(1);
    setCommentsRequested(false);
    setCommentsError(false);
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

  // ── Comments (loaded on demand to avoid unnecessary API calls) ─────────
  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop || !commentsRequested) return;
    let cancelled = false;
    setCommentsLoading(true);
    setCommentsError(false);

    void desktop.api
      .getComments(galleryId, commentsPage)
      .then((page) => {
        if (cancelled) return;
        setComments((prev) => (commentsPage === 1 ? page : [...prev, ...page]));
        setCommentsLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setCommentsError(true);
          setCommentsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [galleryId, commentsPage, commentsRequested]);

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

  const toggleAccountFavourite = useCallback(() => {
    void window.desktop?.auth.toggleFavorite(galleryId, !accountFavourite).then(setAccountFavourite);
  }, [galleryId, accountFavourite]);

  const toggleCollectionItem = useCallback(
    (collectionId: string) => {
      const item = libraryItem();
      if (!item) return;
      void window.desktop?.library.toggleCollectionItem(collectionId, item).then(applyLibrary);
    },
    [libraryItem, applyLibrary]
  );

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
              className={settings?.sfwBlur ? styles.coverBlur : styles.cover}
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

                <button
                  type="button"
                  className={`${styles.action} ${localFavourite ? styles.favActive : ''}`}
                  data-testid="gallery-local-favourite"
                  aria-pressed={localFavourite}
                  onClick={toggleLocalFavourite}
                >
                  <Heart size={14} aria-hidden="true" fill={localFavourite ? 'currentColor' : 'none'} /> {t('gallery.localFavourite')}
                </button>

                {authenticated ? (
                  <button
                    type="button"
                    className={`${styles.action} ${accountFavourite ? styles.favActive : ''}`}
                    data-testid="gallery-account-favourite"
                    aria-pressed={accountFavourite}
                    onClick={toggleAccountFavourite}
                  >
                    <Heart size={14} aria-hidden="true" fill={accountFavourite ? 'currentColor' : 'none'} /> {t('gallery.accountFavourite')}
                  </button>
                ) : null}

                {downloaded ? (
                  <>
                    <span className={styles.state}>{t('gallery.downloaded')}</span>
                    <button
                      type="button"
                      className={styles.action}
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

          {/* Collections picker + inline create */}
          <section className={styles.collections}>
            <h2 className={styles.sectionTitle}>{t('gallery.collections')}</h2>
            <div className={styles.collectionRow}>
              {collections.map((collection) => {
                const member = collection.galleryIds.includes(galleryId);
                return (
                  <button
                    key={collection.id}
                    type="button"
                    className={`${styles.action} ${member ? styles.favActive : ''}`}
                    data-testid={`gallery-collection-${collection.id}`}
                    aria-pressed={member}
                    onClick={() => toggleCollectionItem(collection.id)}
                  >
                    {collection.name}
                  </button>
                );
              })}
            </div>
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
          </section>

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
            <section className={styles.related}>
              <h2 className={styles.sectionTitle}>{t('gallery.related')}</h2>
              <ul className={styles.relatedGrid} data-testid="gallery-related">
                {filteredRelated.map((item) => (
                  <li key={item.id}>
                    <GalleryCard
                      gallery={item}
                      blur={settings?.sfwBlur ?? false}
                      onOpen={(relatedId) => navigate({ name: 'gallery', galleryId: relatedId })}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {/* Comments (loaded on demand) */}
          <section className={styles.comments}>
            <h2 className={styles.sectionTitle}>{t('gallery.comments')}</h2>
            {!commentsRequested ? (
              <button
                type="button"
                className={styles.action}
                onClick={() => setCommentsRequested(true)}
              >
                {t('gallery.comments')}
              </button>
            ) : (
              <>
                {commentsError ? <p className={styles.notice}>{t('gallery.commentsError')}</p> : null}
                {commentsLoading && comments.length === 0 ? (
                  <p className={styles.notice}>{t('browse.loading')}</p>
                ) : null}
                {comments.length === 0 && !commentsLoading && !commentsError ? (
                  <p className={styles.notice}>{t('gallery.commentsEmpty')}</p>
                ) : null}

                <ul className={styles.commentList}>
                  {comments.map((comment) => (
                    <li key={comment.id} className={styles.comment}>
                      <div className={styles.commentHead}>
                        <span className={styles.commentAuthor}>{comment.poster.username}</span>
                        <span className={styles.commentDate}>
                          {new Date(comment.post_date * 1000).toLocaleDateString(locale)}
                        </span>
                      </div>
                      <p className={styles.commentBody}>{comment.body}</p>
                    </li>
                  ))}
                </ul>

                {comments.length >= COMMENTS_PAGE_SIZE ? (
                  <button
                    type="button"
                    className={styles.action}
                    disabled={commentsLoading}
                    onClick={() => setCommentsPage((p) => p + 1)}
                  >
                    {t('gallery.more')}
                  </button>
                ) : null}
              </>
            )}
          </section>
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

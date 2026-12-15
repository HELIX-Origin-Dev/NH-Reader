import { useCallback, useEffect, useState } from 'react';
import type {
  AppSettings,
  DownloadProgress,
  DownloadStatus,
  NhComment,
  NhGalleryDetail,
  NhTag,
  NhTagType,
} from '@shared/types';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n';
import { navigate } from '../app/useRoute';
import { TagChip } from './TagChip';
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

export function GalleryPage({ galleryId, settings }: GalleryPageProps) {
  const { t, locale } = useI18n();
  const [gallery, setGallery] = useState<NhGalleryDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [progress, setProgress] = useState<DownloadProgress | null>(null);
  const [downloaded, setDownloaded] = useState(false);
  const [comments, setComments] = useState<NhComment[]>([]);
  const [commentsPage, setCommentsPage] = useState(1);
  const [commentsError, setCommentsError] = useState(false);
  const [commentsLoading, setCommentsLoading] = useState(false);

  // ── Gallery ─────────────────────────────────────────────────────────────
  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    let cancelled = false;
    setLoading(true);
    setError(false);

    void desktop.api
      .getGallery(galleryId)
      .then((detail) => {
        if (!cancelled) {
          setGallery(detail);
          setLoading(false);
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
  }, [galleryId]);

  // ── Comments (paged) ────────────────────────────────────────────────────
  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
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
  }, [galleryId, commentsPage]);

  // ── Download state for this gallery ────────────────────────────────────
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
      if (!cancelled) {
        setDownloaded(library.downloads.some((d) => d.galleryId === galleryId));
      }
    });

    const offProgress = desktop.on.downloadProgress((p) => {
      if (p.galleryId === galleryId) setProgress(p);
    });
    const offLibrary = desktop.on.libraryChanged((library) => {
      setDownloaded(library.downloads.some((d) => d.galleryId === galleryId));
    });

    return () => {
      cancelled = true;
      offProgress();
      offLibrary();
    };
  }, [galleryId]);

  const startDownload = useCallback(() => {
    if (gallery) void window.desktop?.downloads.start(gallery);
  }, [gallery]);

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
            onClick={() => navigate({ name: 'gallery', galleryId })}
          >
            {t('browse.retry')}
          </button>
        </p>
      ) : null}

      {gallery ? (
        <>
          <div className={styles.header}>
            <img
              className={settings?.sfwBlur ? styles.coverBlur : styles.cover}
              src={gallery.coverUrl}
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
                  onClick={() =>
                    navigate({ name: 'reader', galleryId, page: 1, offline: false })
                  }
                >
                  {t('gallery.read')}
                </button>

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
                  <button type="button" className={styles.action} onClick={startDownload}>
                    {t('gallery.download')}
                  </button>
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

          {/* Comments */}
          <section className={styles.comments}>
            <h2 className={styles.sectionTitle}>{t('gallery.comments')}</h2>
            {commentsError ? <p className={styles.notice}>{t('gallery.commentsError')}</p> : null}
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

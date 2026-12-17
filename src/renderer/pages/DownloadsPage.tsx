import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DownloadProgress, DownloadStatus, LibraryState } from '@shared/types';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n';
import { navigate } from '../app/useRoute';
import { formatBytes } from '../app/formatBytes';
import styles from './library.module.scss';

const STATUS_KEYS: Record<DownloadStatus, MessageKey> = {
  queued: 'library.downloads.status.queued',
  downloading: 'library.downloads.status.downloading',
  retrying: 'library.downloads.status.retrying',
  packing: 'library.downloads.status.packing',
  completed: 'library.downloads.status.completed',
  error: 'library.downloads.status.error',
  cancelled: 'library.downloads.status.cancelled',
};

/**
 * Downloads — the standalone downloads destination (org page set,
 * LZ pattern): finished downloads (read offline / open folder /
 * remove) merged with live queue jobs (retry/cancel), plus the
 * queue drawer (concurrency/throttle/retry controls) opened from
 * the toolbar. Extracted from the old Library downloads tab.
 */
export function DownloadsPage({ onOpenQueue }: { onOpenQueue?: () => void }) {
  const { t } = useI18n();
  const [library, setLibrary] = useState<LibraryState | null>(null);
  const [active, setActive] = useState<DownloadProgress[]>([]);

  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    let cancelled = false;

    void desktop.library.get().then((state) => {
      if (!cancelled) setLibrary(state);
    });
    void desktop.downloads.getActive().then((list) => {
      if (!cancelled) setActive(list);
    });

    const offLibrary = desktop.on.libraryChanged((state) => setLibrary(state));
    const offProgress = desktop.on.downloadProgress((progress) => {
      setActive((prev) => {
        const rest = prev.filter((p) => p.galleryId !== progress.galleryId);
        return [...rest, progress];
      });
    });

    return () => {
      cancelled = true;
      offLibrary();
      offProgress();
    };
  }, []);

  const activeById = useMemo(() => {
    const map = new Map<number, DownloadProgress>();
    for (const progress of active) map.set(progress.galleryId, progress);
    return map;
  }, [active]);

  const openGallery = useCallback((galleryId: number) => {
    navigate({ name: 'gallery', galleryId });
  }, []);

  const removeDownload = useCallback((galleryId: number) => {
    void window.desktop?.downloads.remove(galleryId).then(setLibrary);
  }, []);

  return (
    <section className={styles.page}>
      <h1 className={styles.pageTitle}>{t('library.tab.downloads')}</h1>

      {onOpenQueue && (
        <div className={styles.downloadsToolbar}>
          <button type="button" className={styles.queueButton} onClick={onOpenQueue}>
            {t('topbar.queue', { count: active.length })}
          </button>
        </div>
      )}

      {library?.downloads.length || active.length ? (
        <ul className={styles.rows}>
          {[
            ...(library?.downloads ?? []).map((record) => ({
              galleryId: record.galleryId,
              title: record.title,
              detail: `${formatBytes(record.sizeBytes)} · ${record.format}`,
              progress: activeById.get(record.galleryId),
              finished: true,
            })),
            ...active
              .filter((p) => !library?.downloads.some((d) => d.galleryId === p.galleryId))
              .map((p) => ({
                galleryId: p.galleryId,
                title: p.title,
                detail: t('library.downloads.progress', {
                  done: p.completedPages,
                  total: p.totalPages,
                }),
                progress: p,
                finished: false,
              })),
          ].map((row) => (
            <li key={row.galleryId} className={styles.row}>
              <button type="button" className={styles.rowMain} onClick={() => openGallery(row.galleryId)}>
                <span className={styles.rowTitle}>{row.title}</span>
                <span className={styles.rowMeta}>{row.detail}</span>
                <span className={styles.rowMeta}>
                  {row.progress ? t(STATUS_KEYS[row.progress.status]) : ''}
                </span>
              </button>
              {row.finished ? (
                <>
                  <button
                    type="button"
                    className={styles.rowAction}
                    onClick={() =>
                      navigate({ name: 'reader', galleryId: row.galleryId, page: 1, offline: true })
                    }
                  >
                    {t('library.downloads.readOffline')}
                  </button>
                  <button
                    type="button"
                    className={styles.rowAction}
                    onClick={() => void window.desktop?.downloads.openFolder(row.galleryId)}
                  >
                    {t('library.downloads.openFolder')}
                  </button>
                  <button type="button" className={styles.rowAction} onClick={() => removeDownload(row.galleryId)}>
                    {t('library.downloads.remove')}
                  </button>
                </>
              ) : row.progress?.status === 'error' || row.progress?.status === 'cancelled' ? (
                <button
                  type="button"
                  className={styles.rowAction}
                  onClick={() => void window.desktop?.downloads.retry(row.galleryId)}
                >
                  {t('library.downloads.retry')}
                </button>
              ) : (
                <button
                  type="button"
                  className={styles.rowAction}
                  onClick={() => void window.desktop?.downloads.cancel(row.galleryId)}
                >
                  {t('library.downloads.cancel')}
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.empty}>{t('library.downloads.empty')}</p>
      )}
    </section>
  );
}

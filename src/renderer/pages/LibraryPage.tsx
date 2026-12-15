import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AppSettings,
  CustomCollection,
  DownloadProgress,
  DownloadStatus,
  LibraryState,
} from '@shared/types';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n';
import { navigate } from '../app/useRoute';
import styles from './library.module.scss';

/**
 * Library — favourites, history, collections and downloads.
 *
 * All data is real: `library.get()` loads the state, `on.libraryChanged`
 * keeps it live, and `on.downloadProgress` merges into the active-download
 * map so the Downloads tab shows honest per-page progress. Actions go over
 * the same bridge and arrive back through the change events.
 *
 * Thumbnails honour the SFW blur setting: previews are blurred until hovered
 * deliberately.
 */
type Tab = 'favourites' | 'history' | 'collections' | 'downloads';

const TAB_KEYS: Record<Tab, MessageKey> = {
  favourites: 'library.tab.favourites',
  history: 'library.tab.history',
  collections: 'library.tab.collections',
  downloads: 'library.tab.downloads',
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

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

export function LibraryPage({ settings }: { settings: AppSettings | null }) {
  const { t } = useI18n();
  const blur = settings?.sfwBlur ?? false;
  const [tab, setTab] = useState<Tab>('favourites');
  const [library, setLibrary] = useState<LibraryState | null>(null);
  const [active, setActive] = useState<DownloadProgress[]>([]);
  const [newCollectionName, setNewCollectionName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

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

  const removeFavourite = useCallback((item: LibraryState['localFavorites'][number]) => {
    // Toggling a favourite that exists removes it.
    void window.desktop?.library.toggleLocalFavorite(item).then(setLibrary);
  }, []);

  const clearHistory = useCallback(() => {
    void window.desktop?.library.clearHistory().then(setLibrary);
  }, []);

  const createCollection = useCallback(() => {
    const name = newCollectionName.trim();
    if (!name) return;
    setNewCollectionName('');
    void window.desktop?.library.createCollection(name).then(setLibrary);
  }, [newCollectionName]);

  const commitRename = useCallback((collectionId: string) => {
    const name = renameValue.trim();
    setRenamingId(null);
    if (!name) return;
    void window.desktop?.library.renameCollection(collectionId, name).then(setLibrary);
  }, [renameValue]);

  const deleteCollection = useCallback((collection: CustomCollection) => {
    if (!window.confirm(t('library.collections.delete'))) return;
    void window.desktop?.library.deleteCollection(collection.id).then(setLibrary);
  }, [t]);

  const removeDownload = useCallback((galleryId: number) => {
    void window.desktop?.downloads.remove(galleryId).then(setLibrary);
  }, []);

  const emptyKeys: Record<Tab, MessageKey> = {
    favourites: 'library.favourites.empty',
    history: 'library.history.empty',
    collections: 'library.collections.empty',
    downloads: 'library.downloads.empty',
  };

  const thumbClass = blur ? `${styles.thumb} ${styles.thumbBlur}` : styles.thumb;

  return (
    <section className={styles.page}>
      <h1 className={styles.pageTitle}>{t('library.title')}</h1>

      <div className={styles.tabs} role="tablist">
        {(Object.keys(TAB_KEYS) as Tab[]).map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={`${styles.tab} ${tab === key ? styles.tabActive : ''}`}
            onClick={() => setTab(key)}
          >
            {t(TAB_KEYS[key])}
          </button>
        ))}
      </div>

      {/* Favourites */}
      {tab === 'favourites' ? (
        library?.localFavorites.length ? (
          <ul className={styles.rows}>
            {library.localFavorites.map((item) => (
              <li key={item.galleryId} className={styles.row}>
                <button type="button" className={styles.rowMain} onClick={() => openGallery(item.galleryId)}>
                  <img className={thumbClass} src={item.thumbnailUrl} alt="" loading="lazy" />
                  <span className={styles.rowTitle}>{item.title}</span>
                  <span className={styles.rowMeta}>
                    {t('library.pageCount', { count: item.numPages })}
                  </span>
                </button>
                <button
                  type="button"
                  className={styles.rowAction}
                  onClick={() => removeFavourite(item)}
                >
                  {t('library.favourites.remove')}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.empty}>{t(emptyKeys.favourites)}</p>
        )
      ) : null}

      {/* History */}
      {tab === 'history' ? (
        library?.history.length ? (
          <>
            <div className={styles.tabActions}>
              <button type="button" className={styles.rowAction} onClick={clearHistory}>
                {t('library.history.clear')}
              </button>
            </div>
            <ul className={styles.rows}>
              {library.history.map((item) => (
                <li key={item.galleryId} className={styles.row}>
                  <button type="button" className={styles.rowMain} onClick={() => openGallery(item.galleryId)}>
                    <img className={thumbClass} src={item.thumbnailUrl} alt="" loading="lazy" />
                    <span className={styles.rowTitle}>{item.title}</span>
                    <span className={styles.rowMeta}>
                      {t('library.pageCount', { count: item.numPages })}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={styles.rowAction}
                    onClick={() =>
                      navigate({
                        name: 'reader',
                        galleryId: item.galleryId,
                        page: item.lastPage,
                        offline: false,
                      })
                    }
                  >
                    {t('library.history.resume', { page: item.lastPage })}
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className={styles.empty}>{t(emptyKeys.history)}</p>
        )
      ) : null}

      {/* Collections */}
      {tab === 'collections' ? (
        <>
          <div className={styles.tabActions}>
            <input
              className={styles.input}
              value={newCollectionName}
              placeholder={t('library.collections.namePlaceholder')}
              onChange={(event) => setNewCollectionName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') createCollection();
              }}
            />
            <button
              type="button"
              className={styles.rowAction}
              disabled={!newCollectionName.trim()}
              onClick={createCollection}
            >
              {t('library.collections.create')}
            </button>
          </div>

          {library?.collections.length ? (
            <ul className={styles.rows}>
              {library.collections.map((collection) => (
                <li key={collection.id} className={styles.row}>
                  <div className={styles.rowMain}>
                    {renamingId === collection.id ? (
                      <input
                        className={styles.input}
                        value={renameValue}
                        autoFocus
                        onChange={(event) => setRenameValue(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') commitRename(collection.id);
                          if (event.key === 'Escape') setRenamingId(null);
                        }}
                        onBlur={() => commitRename(collection.id)}
                      />
                    ) : (
                      <span className={styles.rowTitle}>{collection.name}</span>
                    )}
                    <span className={styles.rowMeta}>
                      {t('library.collections.itemCount', { count: collection.galleryIds.length })}
                    </span>
                  </div>
                  <button
                    type="button"
                    className={styles.rowAction}
                    onClick={() => {
                      setRenamingId(collection.id);
                      setRenameValue(collection.name);
                    }}
                  >
                    {t('library.collections.rename')}
                  </button>
                  <button
                    type="button"
                    className={styles.rowAction}
                    onClick={() => deleteCollection(collection)}
                  >
                    {t('library.collections.delete')}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.empty}>{t(emptyKeys.collections)}</p>
          )}
        </>
      ) : null}

      {/* Downloads */}
      {tab === 'downloads' ? (
        library?.downloads.length || active.length ? (
          <ul className={styles.rows}>
            {[
              ...library!.downloads.map((record) => ({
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
                <button
                  type="button"
                  className={styles.rowMain}
                  onClick={() => openGallery(row.galleryId)}
                >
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
                        navigate({
                          name: 'reader',
                          galleryId: row.galleryId,
                          page: 1,
                          offline: true,
                        })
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
                    <button
                      type="button"
                      className={styles.rowAction}
                      onClick={() => removeDownload(row.galleryId)}
                    >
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
          <p className={styles.empty}>{t(emptyKeys.downloads)}</p>
        )
      ) : null}
    </section>
  );
}

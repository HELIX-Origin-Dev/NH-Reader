import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp } from 'lucide-react';
import type {
  AppSettings,
  CustomCollection,
  DownloadProgress,
  DownloadStatus,
  LibraryState,
  NhGallerySummary,
} from '@shared/types';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n';
import { navigate } from '../app/useRoute';
import { formatBytes } from '../app/formatBytes';
import styles from './library.module.scss';
import { GalleryCard } from '../components/GalleryCard';
import { MirrorImage } from '../components/MirrorImage';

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
type Tab = 'favourites' | 'account' | 'history' | 'collections' | 'downloads';

const TAB_KEYS: Record<Tab, MessageKey> = {
  favourites: 'library.tab.favourites',
  account: 'library.tab.account',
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

export function LibraryPage({
  settings,
  tab: routeTab,
  onOpenQueue,
}: {
  settings: AppSettings | null;
  /** Deep link from the shell's sectioned navigation (`#/library?tab=…`). */
  tab?: Tab;
  /** Opens the download-queue drawer (its home since the titlebar declutter). */
  onOpenQueue?: () => void;
}) {
  const { t } = useI18n();
  const blur = settings?.sfwBlur ?? false;
  const [tab, setTab] = useState<Tab>(routeTab ?? 'favourites');

  // Follow shell navigation when it targets a different tab.
  useEffect(() => {
    if (routeTab) setTab(routeTab);
  }, [routeTab]);
  const [library, setLibrary] = useState<LibraryState | null>(null);
  const [active, setActive] = useState<DownloadProgress[]>([]);
  const [newCollectionName, setNewCollectionName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [openCollectionId, setOpenCollectionId] = useState<string | null>(null);
  const [collectionsStatus, setCollectionsStatus] = useState<string | null>(null);
  const [authenticated, setAuthenticated] = useState(false);
  const [accountFavs, setAccountFavs] = useState<NhGallerySummary[]>([]);
  const [accountPage, setAccountPage] = useState(1);
  const [accountNumPages, setAccountNumPages] = useState(1);
  const [accountLoading, setAccountLoading] = useState(false);
  const [accountError, setAccountError] = useState(false);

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

  // Account session (for the account-favourites tab).
  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    let cancelled = false;
    void desktop.auth.getState().then((state) => {
      if (!cancelled) setAuthenticated(state.isAuthenticated);
    });
    const off = desktop.on.authChanged((state) => setAuthenticated(state.isAuthenticated));
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  // Account favourites, paged: page 1 replaces, later pages append.
  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop || tab !== 'account' || !authenticated) return;
    let cancelled = false;
    setAccountLoading(true);
    setAccountError(false);
    void desktop.auth
      .getFavorites(accountPage)
      .then((res) => {
        if (cancelled) return;
        setAccountFavs((prev) => (accountPage === 1 ? (res.result ?? []) : [...prev, ...(res.result ?? [])]));
        setAccountNumPages(res.num_pages ?? 1);
        setAccountLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setAccountError(true);
          setAccountLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [tab, authenticated, accountPage]);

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
    if (openCollectionId === collection.id) setOpenCollectionId(null);
    void window.desktop?.library.deleteCollection(collection.id).then(setLibrary);
  }, [t, openCollectionId]);

  const openCollection = library?.collections.find((c) => c.id === openCollectionId) ?? null;

  const collectionItems = useCallback(
    (collection: CustomCollection) => {
      const byId = new Map((collection.items ?? []).map((item) => [item.galleryId, item]));
      return collection.galleryIds.map((galleryId) => {
        const item = byId.get(galleryId);
        return {
          galleryId,
          title: item?.title ?? `#${galleryId}`,
          thumbnailUrl: item?.thumbnailUrl ?? '',
          numPages: item?.numPages ?? 0,
        };
      });
    },
    []
  );

  const removeCollectionItem = useCallback(
    (collection: CustomCollection, galleryId: number) => {
      const item = (collection.items ?? []).find((i) => i.galleryId === galleryId);
      void window.desktop?.library
        .toggleCollectionItem(collection.id, {
          galleryId,
          title: item?.title,
          thumbnailUrl: item?.thumbnailUrl,
          numPages: item?.numPages,
        })
        .then(setLibrary);
    },
    []
  );

  const moveCollectionItem = useCallback(
    (collection: CustomCollection, galleryId: number, delta: -1 | 1) => {
      const ids = [...collection.galleryIds];
      const index = ids.indexOf(galleryId);
      const swap = index + delta;
      if (index < 0 || swap < 0 || swap >= ids.length) return;
      [ids[index], ids[swap]] = [ids[swap], ids[index]];
      void window.desktop?.library.reorderCollection(collection.id, ids).then(setLibrary);
    },
    []
  );

  const exportCollections = useCallback(async () => {
    const desktop = window.desktop;
    if (!desktop) return;
    const result = await desktop.library.exportCollections();
    setCollectionsStatus(
      result.exported ? t('library.collections.exported', { count: result.count }) : null
    );
  }, [t]);

  const importCollections = useCallback(async () => {
    const desktop = window.desktop;
    if (!desktop) return;
    const result = await desktop.library.importCollections();
    if (result.library) setLibrary(result.library);
    setCollectionsStatus(
      result.imported ? t('library.collections.imported', { count: result.count }) : null
    );
  }, [t]);

  const removeDownload = useCallback((galleryId: number) => {
    void window.desktop?.downloads.remove(galleryId).then(setLibrary);
  }, []);

  const emptyKeys: Record<Tab, MessageKey> = {
    favourites: 'library.favourites.empty',
    account: 'library.account.empty',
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
                  <MirrorImage className={thumbClass} src={item.thumbnailUrl} galleryId={item.galleryId} kind="thumb" alt="" loading="lazy" />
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

      {/* Account favourites */}
      {tab === 'account' ? (
        !authenticated ? (
          <div className={styles.tabActions}>
            <p className={styles.empty}>{t('library.account.signInPrompt')}</p>
            <button
              type="button"
              className={styles.rowAction}
              data-testid="library-account-signin"
              onClick={() => navigate({ name: 'settings' })}
            >
              {t('library.account.signIn')}
            </button>
          </div>
        ) : accountError && accountFavs.length === 0 ? (
          <p className={styles.empty}>{t('browse.error')}</p>
        ) : accountFavs.length === 0 && !accountLoading ? (
          <p className={styles.empty} data-testid="library-account-empty">{t(emptyKeys.account)}</p>
        ) : (
          <>
            <ul className={styles.cardGrid} data-testid="library-account-grid">
              {accountFavs.map((item) => (
                <li key={item.id}>
                  <GalleryCard gallery={item} blur={blur} onOpen={openGallery} />
                </li>
              ))}
            </ul>
            {accountPage < accountNumPages ? (
              <div className={styles.tabActions}>
                <button
                  type="button"
                  className={styles.rowAction}
                  data-testid="library-account-more"
                  disabled={accountLoading}
                  onClick={() => setAccountPage((p) => p + 1)}
                >
                  {accountLoading ? t('browse.loading') : t('gallery.more')}
                </button>
              </div>
            ) : null}
          </>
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
                    <MirrorImage className={thumbClass} src={item.thumbnailUrl} galleryId={item.galleryId} kind="thumb" alt="" loading="lazy" />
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
            <button
              type="button"
              className={styles.rowAction}
              data-testid="library-collections-export"
              onClick={() => void exportCollections()}
            >
              {t('library.collections.export')}
            </button>
            <button
              type="button"
              className={styles.rowAction}
              data-testid="library-collections-import"
              onClick={() => void importCollections()}
            >
              {t('library.collections.import')}
            </button>
            {collectionsStatus ? (
              <span className={styles.rowMeta} data-testid="library-collections-status">
                {collectionsStatus}
              </span>
            ) : null}
          </div>

          {openCollection ? (
            <div data-testid="library-collection-contents">
              <div className={styles.tabActions}>
                <button
                  type="button"
                  className={styles.rowAction}
                  data-testid="library-collection-back"
                  onClick={() => setOpenCollectionId(null)}
                >
                  <ArrowLeft size={14} aria-hidden="true" /> {t('library.collections.back')}
                </button>
                <span className={styles.rowTitle}>{openCollection.name}</span>
              </div>
              {openCollection.galleryIds.length ? (
                <ul className={styles.rows}>
                  {collectionItems(openCollection).map((item, index) => (
                    <li key={item.galleryId} className={styles.row}>
                      <button type="button" className={styles.rowMain} onClick={() => openGallery(item.galleryId)}>
                        {item.thumbnailUrl ? (
                          <MirrorImage className={thumbClass} src={item.thumbnailUrl} galleryId={item.galleryId} kind="thumb" alt="" loading="lazy" />
                        ) : null}
                        <span className={styles.rowTitle}>{item.title}</span>
                        {item.numPages > 0 ? (
                          <span className={styles.rowMeta}>
                            {t('library.pageCount', { count: item.numPages })}
                          </span>
                        ) : null}
                      </button>
                      <button
                        type="button"
                        className={styles.rowAction}
                        data-testid={`library-collection-item-up-${item.galleryId}`}
                        disabled={index === 0}
                        aria-label={t('library.collections.moveUp')}
                        onClick={() => moveCollectionItem(openCollection, item.galleryId, -1)}
                      >
                        <ArrowUp size={16} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className={styles.rowAction}
                        data-testid={`library-collection-item-down-${item.galleryId}`}
                        disabled={index === openCollection.galleryIds.length - 1}
                        aria-label={t('library.collections.moveDown')}
                        onClick={() => moveCollectionItem(openCollection, item.galleryId, 1)}
                      >
                        <ArrowDown size={16} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className={styles.rowAction}
                        onClick={() => removeCollectionItem(openCollection, item.galleryId)}
                      >
                        {t('library.collections.removeItem')}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={styles.empty}>{t('library.collections.emptyContents')}</p>
              )}
            </div>
          ) : library?.collections.length ? (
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
                    data-testid={`library-collection-open-${collection.id}`}
                    onClick={() => setOpenCollectionId(collection.id)}
                  >
                    {t('library.collections.open')}
                  </button>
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
        <>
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
          )}
        </>
      ) : null}
    </section>
  );
}

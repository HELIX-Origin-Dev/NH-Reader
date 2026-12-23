import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, Pencil, Trash2, X } from 'lucide-react';
import type { AppSettings, CustomCollection, LibraryState, NhGallerySummary } from '@shared/types';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n';
import { navigate } from '../app/useRoute';
import { useSignedIn } from '../app/useSignedIn';
import { useGridColumns } from '../app/useGridColumns';
import { formatBytes } from '../app/formatBytes';
import styles from './library.module.scss';
import { GalleryCard } from '../components/GalleryCard';
import { MirrorImage } from '../components/MirrorImage';
import { CoverImage } from '../components/CoverImage';

/**
 * Library — favourites (local + account unified), history and collections.
 * (Downloads graduated to their own destination page.)
 *
 * All data is real: `library.get()` loads the state and
 * `on.libraryChanged` keeps it live. Actions go over the same
 * bridge and arrive back through the change events.
 *
 * Signed out, the whole library (favourites/history/downloads/
 * collections) is login-gated: nothing local is displayed.
 */
type Tab = 'favourites' | 'downloaded' | 'history' | 'collections';

const TAB_KEYS: Record<Tab, MessageKey> = {
  favourites: 'library.tab.favourites',
  downloaded: 'gallery.downloaded',
  history: 'library.tab.history',
  collections: 'library.tab.collections',
};

export function LibraryPage({
  settings: _settings,
  tab: routeTab,
}: {
  settings: AppSettings | null;
  /** Deep link from the shell's sectioned navigation (`#/library?tab=…`). */
  tab?: Tab;
}) {
  const { t } = useI18n();
  const signedIn = useSignedIn();
  const [tab, setTab] = useState<Tab>(routeTab ?? 'favourites');

  // Follow shell navigation when it targets a different tab.
  useEffect(() => {
    if (routeTab) setTab(routeTab);
  }, [routeTab]);
  const [library, setLibrary] = useState<LibraryState | null>(null);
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
  // Favourites pagination: dynamic page size (cols × 4 rows, same hook
  // as Browse/Newest) — the bottom-bar pagination shows once the
  // unified list exceeds one page. Portaled into the shell footer's
  // right slot like Browse, so both bars join flush.
  const { pageSize: favPageSize } = useGridColumns();
  const [favPage, setFavPage] = useState(1);
  const [paginationSlot, setPaginationSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setPaginationSlot(document.getElementById('pagination-slot'));
  }, []);
  useEffect(() => {
    if (tab === 'favourites') setFavPage(1);
    setListPage(1);
  }, [tab]);
  // Generic list pagination (Downloaded/History/Collections): same
  // dynamic page-size cap, same bottom-bar slot. One `listPage` state
  // serves whichever tab/collection view is active.
  const [listPage, setListPage] = useState(1);
  useEffect(() => {
    setListPage(1);
  }, [openCollectionId]);

  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    let cancelled = false;

    void desktop.library.get().then((state) => {
      if (!cancelled) setLibrary(state);
    });

    const offLibrary = desktop.on.libraryChanged((state) => setLibrary(state));

    return () => {
      cancelled = true;
      offLibrary();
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
    if (!desktop || tab !== 'favourites' || !authenticated) return;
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

  const openGallery = useCallback((galleryId: number) => {
    navigate({ name: 'gallery', galleryId });
  }, []);

  // Heart toggle on unified favourite cards: local entries toggle off
  // locally (tombstoned by the store); account-only entries record a
  // removal tombstone so the next sync pushes the removal account-side.
  const toggleUnifiedFavourite = useCallback(
    (galleryId: number) => {
      const desktop = window.desktop;
      if (!desktop) return;
      const local = library?.localFavorites.find((f) => f.galleryId === galleryId);
      if (local) {
        void desktop.library.toggleLocalFavorite(local).then(setLibrary);
      } else {
        void desktop.library.recordFavouriteRemoval(galleryId).then(setLibrary);
      }
    },
    [library]
  );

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

  const downloadedIds = useMemo(
    () => new Set((library?.downloads ?? []).map((d) => d.galleryId)),
    [library]
  );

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

  const emptyKeys: Record<Tab, MessageKey> = {
    favourites: 'library.favourites.empty',
    downloaded: 'library.downloads.empty',
    history: 'library.history.empty',
    collections: 'library.collections.empty',
  };

  // Unified favourites (user direction 2026-12-20): ONE tab covering
  // local + account favourites, deduped by gallery id and SORTED BY
  // NAME — just the user's favourites, with no local/account grouping
  // or ordering distinction. The old separate Account tab was a
  // redundant duplicate section.
  const unifiedFavourites = useMemo(() => {
    const seen = new Set<number>();
    const out: NhGallerySummary[] = [];
    for (const item of library?.localFavorites ?? []) {
      seen.add(item.galleryId);
      out.push({
        id: item.galleryId,
        media_id: '',
        english_title: item.title,
        japanese_title: null,
        thumbnail: '',
        thumbnail_width: 0,
        thumbnail_height: 0,
        num_pages: item.numPages,
        num_favorites: 0,
        tag_ids: [],
        thumbnailUrl: item.thumbnailUrl,
      });
    }
    const tombstones = new Set(library?.pendingFavouriteRemovals ?? []);
    for (const g of accountFavs) {
      if (!seen.has(g.id) && !tombstones.has(g.id)) {
        seen.add(g.id);
        out.push(g);
      }
    }
    out.sort((a, b) =>
      a.english_title.localeCompare(b.english_title, undefined, { sensitivity: 'base' })
    );
    return out;
  }, [library, accountFavs]);

  const favTotalPages = Math.max(1, Math.ceil(unifiedFavourites.length / favPageSize));
  const hasMoreAccountFavs = authenticated && accountPage < accountNumPages;
  const clampedFavPage = Math.min(favPage, favTotalPages);
  const displayedFavourites = unifiedFavourites.slice(
    (clampedFavPage - 1) * favPageSize,
    clampedFavPage * favPageSize
  );
  const hasNextFavPage = clampedFavPage < favTotalPages || hasMoreAccountFavs;

  const gotoFavPage = useCallback(
    (page: number) => {
      const next = Math.max(1, page);
      setFavPage(next);
      // Advancing past the loaded unified list pulls the next account
      // favourites page (append model) so Next never dead-ends.
      if (next > favTotalPages && hasMoreAccountFavs) {
        setAccountPage((p) => p + 1);
      }
      document.querySelector('main')?.scrollTo({ top: 0 });
    },
    [favTotalPages, hasMoreAccountFavs]
  );

  // Generic paged lists (same dynamic cap as favourites): each list
  // clamps its own page, slices, and reports its total for the shared
  // bottom-bar pagination.
  const pageCountFor = (count: number) => Math.max(1, Math.ceil(count / favPageSize));
  const downloadsTotalPages = pageCountFor(library?.downloads.length ?? 0);
  const historyTotalPages = pageCountFor(library?.history.length ?? 0);
  const collectionsTotalPages = pageCountFor(library?.collections.length ?? 0);
  const collectionContentsTotalPages = pageCountFor(openCollection?.galleryIds.length ?? 0);
  const downloadsPage = Math.min(listPage, downloadsTotalPages);
  const historyPage = Math.min(listPage, historyTotalPages);
  const collectionsPage = Math.min(listPage, collectionsTotalPages);
  const collectionContentsPage = Math.min(listPage, collectionContentsTotalPages);
  const pagedDownloads = (library?.downloads ?? []).slice(
    (downloadsPage - 1) * favPageSize,
    downloadsPage * favPageSize
  );
  const pagedHistory = (library?.history ?? []).slice(
    (historyPage - 1) * favPageSize,
    historyPage * favPageSize
  );
  const pagedCollections = (library?.collections ?? []).slice(
    (collectionsPage - 1) * favPageSize,
    collectionsPage * favPageSize
  );
  const collectionContentsStart = (collectionContentsPage - 1) * favPageSize;
  const activeTotalPages =
    tab === 'downloaded'
      ? downloadsTotalPages
      : tab === 'history'
        ? historyTotalPages
        : tab === 'collections'
          ? openCollection
            ? collectionContentsTotalPages
            : collectionsTotalPages
          : 1;
  const activeListPage = Math.min(listPage, activeTotalPages);

  const gotoListPage = useCallback((page: number) => {
    setListPage(Math.max(1, page));
    document.querySelector('main')?.scrollTo({ top: 0 });
  }, []);

  // Signed-out lock: thumbs stay blurred (no hover reveal) until sign-in.
  const thumbClass = !authenticated ? `${styles.thumb} ${styles.thumbLocked}` : styles.thumb;

  // Login gate: no local content (favourites/history/downloads/
  // collections) is displayed while signed out.
  if (signedIn === false) {
    return (
      <section className={styles.page}>
        <h1 className={styles.pageTitle}>{t('library.title')}</h1>
        <p className={styles.empty}>{t('gallery.signInRequired')}</p>
      </section>
    );
  }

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

      {/* Favourites — unified local + account grid (deduped) */}
      {tab === 'favourites' ? (
        unifiedFavourites.length === 0 && !accountLoading ? (
          accountError && authenticated ? (
            <p className={styles.empty}>{t('browse.error')}</p>
          ) : (
            <p className={styles.empty}>{t(emptyKeys.favourites)}</p>
          )
        ) : (
          <>
            <ul className={styles.cardGrid} data-testid="library-favourites-grid">
              {displayedFavourites.map((summary) => (
                <li key={summary.id}>
                  <GalleryCard
                    gallery={summary}
                    locked={!authenticated}
                    favourite
                    onToggleFavourite={toggleUnifiedFavourite}
                    onOpen={openGallery}
                  />
                </li>
              ))}
            </ul>
            {paginationSlot && (favTotalPages > 1 || hasMoreAccountFavs)
              ? createPortal(
                  <nav className={`${styles.pagination} pad`} aria-label={t('library.tab.favourites')}>
                    <button
                      type="button"
                      className={styles.rowAction}
                      data-testid="library-favourites-prev"
                      disabled={clampedFavPage <= 1}
                      onClick={() => gotoFavPage(clampedFavPage - 1)}
                    >
                      {t('browse.prev')}
                    </button>
                    <span className={styles.pageIndicator}>
                      {hasNextFavPage
                        ? t('gallery.pageNumber', { page: clampedFavPage })
                        : `${clampedFavPage} / ${favTotalPages}`}
                    </span>
                    <button
                      type="button"
                      className={styles.rowAction}
                      data-testid="library-favourites-more"
                      disabled={!hasNextFavPage || accountLoading}
                      onClick={() => gotoFavPage(clampedFavPage + 1)}
                    >
                      {accountLoading ? t('browse.loading') : t('browse.next')}
                    </button>
                  </nav>,
                  paginationSlot
                )
              : null}
          </>
        )
      ) : null}

      {/* Downloaded (offline shelf) */}
      {tab === 'downloaded' ? (
        library?.downloads.length ? (
          <ul className={styles.rows}>
            {pagedDownloads.map((item) => (
              <li key={item.galleryId} className={styles.row}>
                <button
                  type="button"
                  className={styles.rowMain}
                  onClick={() => navigate({ name: 'reader', galleryId: item.galleryId, page: 1, offline: true })}
                >
                  <CoverImage
                    className={thumbClass}
                    coverPath={item.coverPath}
                    galleryId={item.galleryId}
                    alt=""
                    loading="lazy"
                  />
                  <span className={styles.rowTitle}>{item.title}</span>
                  <span className={styles.rowMeta}>
                    {formatBytes(item.sizeBytes)} · {item.format.toUpperCase()} ·{' '}
                    {t('library.pageCount', { count: item.numPages })}
                  </span>
                </button>
                <button
                  type="button"
                  className={styles.rowAction}
                  onClick={() => void window.desktop?.downloads.remove(item.galleryId).then(setLibrary)}
                >
                  {t('library.downloads.remove')}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.empty}>{t(emptyKeys.downloaded)}</p>
        )
      ) : null}

      {/* History */}
      {tab === 'history' ? (
        library?.history.length ? (
          <>
            <div className={styles.tabActions}>
              <button type="button" className={`${styles.rowAction} ${styles.rowActionEnd}`} onClick={clearHistory}>
                {t('library.history.clear')}
              </button>
            </div>
            <ul className={styles.rows}>
              {pagedHistory.map((item) => (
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
                        offline: downloadedIds.has(item.galleryId),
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
              {openCollection.galleryIds.length ? (
                <ul className={styles.cardGrid} data-testid="library-collection-grid">
                  {collectionItems(openCollection).map((item, index) =>
                    index >= collectionContentsStart && index < collectionContentsStart + favPageSize ? (
                    <li key={item.galleryId}>
                      <div className={styles.collectionItemTile}>
                        <GalleryCard
                          gallery={{
                            id: item.galleryId,
                            media_id: '',
                            english_title: item.title,
                            japanese_title: null,
                            thumbnail: '',
                            thumbnail_width: 0,
                            thumbnail_height: 0,
                            num_pages: item.numPages,
                            num_favorites: 0,
                            tag_ids: [],
                            thumbnailUrl: item.thumbnailUrl,
                          }}
                          locked={!authenticated}
                          onOpen={openGallery}
                        />
                        <div className={`${styles.tileActions} pad`}>
                          <button
                            type="button"
                            className={`${styles.rowAction}`}
                            data-testid={`library-collection-item-up-${item.galleryId}`}
                            disabled={index === 0}
                            aria-label={t('library.collections.moveUp')}
                            title={t('library.collections.moveUp')}
                            onClick={() => moveCollectionItem(openCollection, item.galleryId, -1)}
                          >
                            <ArrowUp size={16} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className={`${styles.rowAction}`}
                            data-testid={`library-collection-item-down-${item.galleryId}`}
                            disabled={index === openCollection.galleryIds.length - 1}
                            aria-label={t('library.collections.moveDown')}
                            title={t('library.collections.moveDown')}
                            onClick={() => moveCollectionItem(openCollection, item.galleryId, 1)}
                          >
                            <ArrowDown size={16} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className={`${styles.rowAction}`}
                            aria-label={t('library.collections.removeItem')}
                            title={t('library.collections.removeItem')}
                            onClick={() => removeCollectionItem(openCollection, item.galleryId)}
                          >
                            <X size={16} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    </li>
                    ) : null
                  )}
                </ul>
              ) : (
                <p className={styles.empty}>{t('library.collections.emptyContents')}</p>
              )}
            </div>
          ) : library?.collections.length ? (
            <ul className={styles.cardGrid} data-testid="library-collections-grid">
              {pagedCollections.map((collection) => {
                // Tile cover = first doujin in the collection.
                const firstItem = collectionItems(collection)[0];
                return (
                  <li key={collection.id}>
                    <div className={styles.collectionTile}>
                      <button
                        type="button"
                        className={styles.collectionCoverBtn}
                        data-testid={`library-collection-open-${collection.id}`}
                        aria-label={collection.name}
                        onClick={() => setOpenCollectionId(collection.id)}
                      >
                        <span className={styles.collectionCoverWrap}>
                          {firstItem?.thumbnailUrl ? (
                            <MirrorImage
                              className={authenticated ? styles.collectionCover : styles.collectionCoverLocked}
                              src={firstItem.thumbnailUrl}
                              galleryId={firstItem.galleryId}
                              kind="thumb"
                              alt=""
                              loading="lazy"
                            />
                          ) : (
                            <span className={styles.collectionCoverFallback} aria-hidden="true" />
                          )}
                          <span className={styles.collectionCountBadge}>
                            {t('library.collections.itemCount', { count: collection.galleryIds.length })}
                          </span>
                        </span>
                      </button>
                      <div className={`${styles.collectionBody} pad`}>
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
                          <button
                            type="button"
                            className={styles.collectionNameBtn}
                            title={collection.name}
                            onClick={() => setOpenCollectionId(collection.id)}
                          >
                            {collection.name}
                          </button>
                        )}
                        <span className={styles.collectionMeta}>
                          {t('library.collections.itemCount', { count: collection.galleryIds.length })}
                        </span>
                      </div>
                      <div className={`${styles.tileActions} pad`}>
                        <button
                          type="button"
                          className={`${styles.rowAction}`}
                          aria-label={t('library.collections.rename')}
                          title={t('library.collections.rename')}
                          onClick={() => {
                            setRenamingId(collection.id);
                            setRenameValue(collection.name);
                          }}
                        >
                          <Pencil size={16} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className={`${styles.rowAction}`}
                          aria-label={t('library.collections.delete')}
                          title={t('library.collections.delete')}
                          onClick={() => deleteCollection(collection)}
                        >
                          <Trash2 size={16} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className={styles.empty}>{t(emptyKeys.collections)}</p>
          )}
        </>
      ) : null}

      {/* Shared bottom-bar pagination for the non-favourites lists:
          shown only when the active list exceeds one dynamic page. */}
      {tab !== 'favourites' && paginationSlot && activeTotalPages > 1
        ? createPortal(
            <nav className={`${styles.pagination} pad`} aria-label={t('library.title')}>
              <button
                type="button"
                className={styles.rowAction}
                data-testid="library-pagination-prev"
                disabled={activeListPage <= 1}
                onClick={() => gotoListPage(activeListPage - 1)}
              >
                {t('browse.prev')}
              </button>
              <span className={styles.pageIndicator}>
                {activeListPage < activeTotalPages
                  ? t('gallery.pageNumber', { page: activeListPage })
                  : `${activeListPage} / ${activeTotalPages}`}
              </span>
              <button
                type="button"
                className={styles.rowAction}
                data-testid="library-pagination-next"
                disabled={activeListPage >= activeTotalPages}
                onClick={() => gotoListPage(activeListPage + 1)}
              >
                {t('browse.next')}
              </button>
            </nav>,
            paginationSlot
          )
        : null}

    </section>
  );
}

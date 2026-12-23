import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Download } from 'lucide-react';
import type { DownloadProgress, DownloadStatus, LibraryState } from '@shared/types';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n';
import { navigate } from '../app/useRoute';
import { useSignedIn } from '../app/useSignedIn';
import { formatBytes } from '../app/formatBytes';
import { CoverImage } from '../components/CoverImage';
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

const ACTIVE_STATUSES = new Set<DownloadStatus>(['queued', 'downloading', 'retrying', 'packing']);
// Cancelled is NOT failed (user direction): it gets its own neutral
// state — Retry/Remove actions, no failure styling, not counted in
// the Failed stat/filter.
const FAILED_STATUSES = new Set<DownloadStatus>(['error']);

type Filter = 'all' | 'active' | 'completed' | 'failed';

interface JobRow {
  galleryId: number;
  title: string;
  finished: boolean;
  progress?: DownloadProgress;
  detail: string;
}

/**
 * Downloads — professional download tracking/management page (LZ anatomy):
 * header with queue summary + actions, statistics cards (active / queued /
 * total speed / completed / failed / storage), filter tabs with counts,
 * bulk actions (cancel active / retry failed / remove completed), and job
 * cards with progress bars, live speed, and per-state actions. Finished
 * downloads also live in Library → Downloaded as the offline shelf.
 */
export function DownloadsPage({ onOpenQueue }: { onOpenQueue?: () => void }) {
  const { t } = useI18n();
  const signedIn = useSignedIn();
  const [library, setLibrary] = useState<LibraryState | null>(null);
  const [active, setActive] = useState<DownloadProgress[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const [openDetails, setOpenDetails] = useState<Record<number, boolean>>({});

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

  const finished = library?.downloads ?? [];
  const jobs = useMemo(
    () => active.filter((p) => !finished.some((d) => d.galleryId === p.galleryId)),
    [active, finished]
  );

  const activeJobs = jobs.filter((p) => ACTIVE_STATUSES.has(p.status));
  const queuedCount = jobs.filter((p) => p.status === 'queued').length;
  const failedJobs = jobs.filter((p) => FAILED_STATUSES.has(p.status));
  const totalSpeed = activeJobs.reduce((sum, p) => sum + (p.speedBps ?? 0), 0);
  const storageBytes = finished.reduce((sum, d) => sum + (d.sizeBytes || 0), 0);

  const rows: JobRow[] = useMemo(() => {
    const jobRows: JobRow[] = jobs.map((p) => {
      const speed = p.speedBps && p.speedBps > 0 ? ` · ${formatBytes(p.speedBps)}/s` : '';
      return {
        galleryId: p.galleryId,
        title: p.title,
        finished: false,
        progress: p,
        detail: `${t('library.downloads.progress', { done: p.completedPages, total: p.totalPages })}${speed}`,
      };
    });
    const finishedRows: JobRow[] = finished.map((record) => ({
      galleryId: record.galleryId,
      title: record.title,
      finished: true,
      detail: `${formatBytes(record.sizeBytes)} · ${record.format.toUpperCase()} · ${t('library.pageCount', { count: record.numPages })}`,
    }));
    const all = [...jobRows, ...finishedRows];
    if (filter === 'active') return jobRows.filter((r) => r.progress && ACTIVE_STATUSES.has(r.progress.status));
    if (filter === 'failed') return jobRows.filter((r) => r.progress && FAILED_STATUSES.has(r.progress.status));
    if (filter === 'completed') return finishedRows;
    return all;
  }, [jobs, finished, filter, t]);

  const cancelActive = useCallback(() => {
    for (const job of activeJobs) void window.desktop?.downloads.cancel(job.galleryId);
  }, [activeJobs]);

  const retryFailed = useCallback(() => {
    for (const job of failedJobs) void window.desktop?.downloads.retry(job.galleryId);
  }, [failedJobs]);

  const removeCompleted = useCallback(async () => {
    const desktop = window.desktop;
    if (!desktop) return;
    let state = library;
    for (const record of finished) {
      state = await desktop.downloads.remove(record.galleryId);
    }
    if (state) setLibrary(state);
  }, [finished, library]);

  const removeDownload = useCallback((galleryId: number) => {
    void (async () => {
      const desktop = window.desktop;
      if (!desktop) return;
      // Bridge cancels/drops the job (queued, active, failed or
      // finished) and persists the queue; refresh both lists so the
      // row disappears immediately.
      setLibrary(await desktop.downloads.remove(galleryId));
      setActive(await desktop.downloads.getActive());
    })();
  }, []);

  const filterTabs: Array<{ id: Filter; label: string }> = [
    { id: 'all', label: `${t('library.downloads.filterAll')} (${jobs.length + finished.length})` },
    { id: 'active', label: `${t('library.downloads.active')} (${activeJobs.length})` },
    { id: 'completed', label: `${t('library.downloads.status.completed')} (${finished.length})` },
    { id: 'failed', label: `${t('library.downloads.failed')} (${failedJobs.length})` },
  ];

  const stats: Array<{ label: string; value: string }> = [
    { label: t('library.downloads.active'), value: String(activeJobs.length) },
    { label: t('library.downloads.status.queued'), value: String(queuedCount) },
    { label: t('library.downloads.speed'), value: totalSpeed > 0 ? `${formatBytes(totalSpeed)}/s` : '—' },
    { label: t('library.downloads.status.completed'), value: String(finished.length) },
    { label: t('library.downloads.failed'), value: String(failedJobs.length) },
    { label: t('library.downloads.storage'), value: formatBytes(storageBytes) },
  ];

  const hasAny = jobs.length > 0 || finished.length > 0;

  // Login gate: locally downloaded content is not displayed signed-out
  // (data remains on disk and reappears after sign-in).
  if (signedIn === false) {
    return (
      <section className={styles.page}>
        <h1 className={styles.pageTitle}>{t('library.tab.downloads')}</h1>
        <p className={styles.empty}>{t('gallery.signInRequired')}</p>
      </section>
    );
  }

  return (
    <section className={styles.page}>
      <div className={styles.dlHeader}>
        <div>
          <h1 className={styles.pageTitle}>{t('library.tab.downloads')}</h1>
          <p className={styles.dlSubtitle}>
            {t('library.downloads.active')} {activeJobs.length}
            {totalSpeed > 0 ? ` · ${formatBytes(totalSpeed)}/s` : ''}
          </p>
        </div>
        <div className={styles.dlHeaderActions}>
          {onOpenQueue ? (
            <button type="button" className={styles.queueButton} onClick={onOpenQueue}>
              {t('topbar.queue', { count: active.length })}
            </button>
          ) : null}
          <button
            type="button"
            className={styles.rowAction}
            data-testid="downloads-remove-completed"
            disabled={finished.length === 0}
            onClick={() => void removeCompleted()}
          >
            {t('library.downloads.removeCompleted')}
          </button>
        </div>
      </div>

      {hasAny ? (
        <>
          <div className={styles.dlStats}>
            {stats.map((stat) => (
              <div key={stat.label} className={styles.dlStat}>
                <span className={styles.dlStatLabel}>{stat.label}</span>
                <strong className={styles.dlStatValue}>{stat.value}</strong>
              </div>
            ))}
          </div>

          <div className={styles.tabs} role="tablist" aria-label={t('library.tab.downloads')}>
            {filterTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={filter === tab.id}
                className={`${styles.tab} ${filter === tab.id ? styles.tabActive : ''}`}
                data-testid={`downloads-filter-${tab.id}`}
                onClick={() => setFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className={styles.dlBulkBar}>
            <button
              type="button"
              className={styles.rowAction}
              data-testid="downloads-cancel-active"
              disabled={activeJobs.length === 0}
              onClick={cancelActive}
            >
              {t('library.downloads.cancelAll')} ({activeJobs.length})
            </button>
            <button
              type="button"
              className={styles.rowAction}
              data-testid="downloads-retry-failed"
              disabled={failedJobs.length === 0}
              onClick={retryFailed}
            >
              {t('library.downloads.retryFailed')} ({failedJobs.length})
            </button>
          </div>
        </>
      ) : null}

      {rows.length ? (
        <ul className={styles.rows}>
          {rows.map((row) => {
            const pct =
              row.progress && row.progress.totalPages > 0
                ? Math.min(100, Math.round((row.progress.completedPages / row.progress.totalPages) * 100))
                : 0;
            const failed = row.progress ? FAILED_STATUSES.has(row.progress.status) : false;
            const finishedRecord = row.finished ? finished.find((d) => d.galleryId === row.galleryId) : undefined;
            const detailsOpen = Boolean(openDetails[row.galleryId]);
            const retryInSec =
              row.progress?.nextRetryAt && row.progress.nextRetryAt > Date.now()
                ? Math.ceil((row.progress.nextRetryAt - Date.now()) / 1000)
                : null;
            const statusDetail = failed
              ? (row.progress?.error ?? t(STATUS_KEYS[row.progress!.status]))
              : row.progress?.status === 'retrying'
                ? `${t(STATUS_KEYS.retrying)} ${row.progress.retryCount ?? 0}/${row.progress.maxRetries ?? '—'}${retryInSec ? ` · ${retryInSec}s` : ''}`
                : row.detail;
            const detailFacts: Array<[string, string]> = [
              ['Format', (row.progress?.format ?? finishedRecord?.format ?? '').toUpperCase()],
              [
                'Pages',
                row.finished
                  ? String(finishedRecord?.numPages ?? '')
                  : `${row.progress?.completedPages ?? 0} / ${row.progress?.totalPages ?? 0}`,
              ],
              ...(row.progress
                ? ([['Retries', `${row.progress.retryCount ?? 0} / ${row.progress.maxRetries ?? '—'}`]] as Array<[string, string]>)
                : []),
              ...(retryInSec ? ([['Next retry', `${retryInSec}s`]] as Array<[string, string]>) : []),
              ['Output', finishedRecord?.outputPath ?? row.progress?.outputPath ?? '—'],
              ...(row.progress?.error ? ([['Error', row.progress.error]] as Array<[string, string]>) : []),
            ];
            return (
              <li key={row.galleryId} className={styles.dlCard}>
                <div className={styles.dlCardTop}>
                  {finishedRecord ? (
                    <CoverImage
                      className={styles.thumb}
                      coverPath={finishedRecord.coverPath}
                      galleryId={row.galleryId}
                      alt=""
                      loading="lazy"
                    />
                  ) : (
                    <span className={styles.dlThumbFallback} aria-hidden="true">
                      <Download size={20} />
                    </span>
                  )}
                  <button
                    type="button"
                    className={styles.dlMain}
                    onClick={() => navigate({ name: 'gallery', galleryId: row.galleryId })}
                  >
                    <span className={styles.dlTitle}>{row.title}</span>
                    <span className={styles.dlMeta}>
                      {row.finished ? finishedRecord?.format.toUpperCase() : row.progress?.format.toUpperCase()}
                    </span>
                  </button>
                  <span className={`${styles.dlBadge} ${failed ? styles.dlBadgeFailed : ''}`}>
                    {row.progress ? t(STATUS_KEYS[row.progress.status]) : t('library.downloads.status.completed')}
                  </span>
                  <button
                    type="button"
                    className={styles.rowAction}
                    data-testid={`downloads-details-${row.galleryId}`}
                    aria-expanded={detailsOpen}
                    onClick={() =>
                      setOpenDetails((prev) => ({ ...prev, [row.galleryId]: !prev[row.galleryId] }))
                    }
                  >
                    {detailsOpen ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}{' '}
                    {t('library.downloads.details')}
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
                  ) : failed || row.progress?.status === 'cancelled' ? (
                    <>
                      <button
                        type="button"
                        className={styles.rowAction}
                        onClick={() => void window.desktop?.downloads.retry(row.galleryId)}
                      >
                        {t('library.downloads.retry')}
                      </button>
                      <button
                        type="button"
                        className={styles.rowAction}
                        data-testid={`downloads-remove-${row.galleryId}`}
                        onClick={() => removeDownload(row.galleryId)}
                      >
                        {t('library.downloads.remove')}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className={styles.rowAction}
                        onClick={() => void window.desktop?.downloads.cancel(row.galleryId)}
                      >
                        {t('library.downloads.cancel')}
                      </button>
                      <button
                        type="button"
                        className={styles.rowAction}
                        data-testid={`downloads-remove-${row.galleryId}`}
                        onClick={() => removeDownload(row.galleryId)}
                      >
                        {t('library.downloads.remove')}
                      </button>
                    </>
                  )}
                </div>
                <span className={styles.dlProgressTrack}>
                  <span
                    className={`${styles.dlProgressBar} ${failed ? styles.dlProgressBarFailed : ''}`}
                    style={{ width: `${row.finished ? 100 : pct}%` }}
                  />
                </span>
                <div className={styles.dlStatsRow}>
                  <span>{statusDetail}</span>
                  <span>
                    {row.finished
                      ? ''
                      : `${pct}%${row.progress?.speedBps && row.progress.speedBps > 0 ? ` · ${formatBytes(row.progress.speedBps)}/s` : ''}`}
                  </span>
                </div>
                {detailsOpen ? (
                  <div className={styles.dlDetails}>
                    {detailFacts.map(([label, value]) => (
                      <span key={label} className={styles.dlDetail}>
                        <span className={styles.dlDetailLabel}>{label}</span> {value}
                      </span>
                    ))}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className={styles.empty}>{t('library.downloads.empty')}</p>
      )}
    </section>
  );
}

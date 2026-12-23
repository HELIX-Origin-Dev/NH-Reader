import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AppSettings,
  DownloadProgress,
  DownloadQueueSettings,
  DownloadStatus,
  DownloadedGallery,
} from '@shared/types';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n';
import { formatBytes } from '../app/formatBytes';
import { goBack, navigate } from '../app/useRoute';
import styles from '../components/downloadqueue.module.scss';

/**
 * Download queue sub-page (`#/queue`) — the global view of the
 * download queue: live jobs with status pills (including retry
 * countdowns), progress and speed, per-job actions, finished
 * downloads, and the queue controls (concurrency / throttle / retry
 * presets) that write the same `downloadQueue` settings as the
 * Settings page. Opened from Settings/Downloads; Back returns.
 */

const STATUS_KEYS: Record<DownloadStatus, MessageKey> = {
  queued: 'library.downloads.status.queued',
  downloading: 'library.downloads.status.downloading',
  retrying: 'library.downloads.status.retrying',
  packing: 'library.downloads.status.packing',
  completed: 'library.downloads.status.completed',
  error: 'library.downloads.status.error',
  cancelled: 'library.downloads.status.cancelled',
};

const TERMINAL: ReadonlySet<DownloadStatus> = new Set(['completed', 'error', 'cancelled']);
const CONCURRENCY_PRESETS = [1, 2, 3, 4];
const THROTTLE_PRESETS = [0, 256, 512, 1024, 2048];
const RETRY_PRESETS = [0, 1, 3, 5, 10];
const DELAY_PRESETS = [1, 5, 15, 30, 60];

function withCurrent(presets: number[], current: number): number[] {
  return presets.includes(current) ? presets : [...presets, current].sort((a, b) => a - b);
}

export function DownloadQueuePage({
  settings,
  onSettings,
}: {
  settings: AppSettings | null;
  onSettings: (next: AppSettings) => void;
}) {
  const { t } = useI18n();
  const [jobs, setJobs] = useState<DownloadProgress[]>([]);
  const [records, setRecords] = useState<DownloadedGallery[]>([]);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    let cancelled = false;
    void desktop.downloads.getActive().then((list) => {
      if (!cancelled) setJobs(list);
    });
    void desktop.library.get().then((library) => {
      if (!cancelled) setRecords(library.downloads);
    });
    const offProgress = desktop.on.downloadProgress((progress) => {
      setJobs((prev) => {
        const rest = prev.filter((p) => p.galleryId !== progress.galleryId);
        return [...rest, progress];
      });
      if (progress.status === 'completed') {
        void desktop.library.get().then((library) => setRecords(library.downloads));
      }
    });
    const offLibrary = desktop.on.libraryChanged((library) => setRecords(library.downloads));
    return () => {
      cancelled = true;
      offProgress();
      offLibrary();
    };
  }, []);

  const anyRetrying = jobs.some((j) => j.status === 'retrying' && j.nextRetryAt);
  useEffect(() => {
    if (!anyRetrying) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [anyRetrying]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') goBack();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const patchQueue = useCallback(
    (partial: Partial<DownloadQueueSettings>) => {
      const desktop = window.desktop;
      if (!desktop || !settings) return;
      void desktop.settings
        .update({ downloadQueue: { ...settings.downloadQueue, ...partial } })
        .then(onSettings);
    },
    [settings, onSettings]
  );

  const q = settings?.downloadQueue;

  const rows = useMemo(() => {
    const recordIds = new Set(records.map((r) => r.galleryId));
    return {
      active: jobs.filter((j) => !recordIds.has(j.galleryId)),
      finished: records,
    };
  }, [jobs, records]);

  const statusLabel = (job: DownloadProgress): string => {
    if (job.status === 'retrying' && job.nextRetryAt) {
      const seconds = Math.max(0, Math.ceil((job.nextRetryAt - now) / 1000));
      return t('queue.retryIn', {
        seconds,
        attempt: job.retryCount ?? 0,
        max: job.maxRetries ?? 0,
      });
    }
    return t(STATUS_KEYS[job.status]);
  };

  const openGallery = (galleryId: number) => {
    navigate({ name: 'gallery', galleryId });
  };

  return (
    <section className={styles.page} data-testid="queue-page">
      <div className={styles.header}>
        <button type="button" className={styles.action} data-testid="queue-back" onClick={() => goBack()}>
          {t('queue.back')}
        </button>
        <h1 className={styles.pageTitle}>{t('queue.title')}</h1>
      </div>

        <div className={styles.controls}>
          <label className={styles.control}>
            <span>{t('settings.downloads.concurrency')}</span>
            <select
              data-testid="queue-concurrency"
              value={q?.maxConcurrency ?? 2}
              onChange={(e) => patchQueue({ maxConcurrency: Number(e.target.value) })}
            >
              {withCurrent(CONCURRENCY_PRESETS, q?.maxConcurrency ?? 2).map((v) => (
                <option key={v} value={v}>{v}</option>
              ))}
            </select>
          </label>
          <label className={styles.control}>
            <span>{t('settings.downloads.throttle')}</span>
            <select
              data-testid="queue-throttle"
              value={q?.throttleKbps ?? 0}
              onChange={(e) => patchQueue({ throttleKbps: Number(e.target.value) })}
            >
              {withCurrent(THROTTLE_PRESETS, q?.throttleKbps ?? 0).map((v) => (
                <option key={v} value={v}>{v === 0 ? t('queue.unlimited') : `${v} KB/s`}</option>
              ))}
            </select>
          </label>
          <label className={styles.control}>
            <span>{t('settings.downloads.retries')}</span>
            <select
              data-testid="queue-retries"
              value={q?.maxRetries ?? 3}
              onChange={(e) => patchQueue({ maxRetries: Number(e.target.value) })}
            >
              {withCurrent(RETRY_PRESETS, q?.maxRetries ?? 3).map((v) => (
                <option key={v} value={v}>{v}</option>
              ))}
            </select>
          </label>
          <label className={styles.control}>
            <span>{t('settings.downloads.retryDelay')}</span>
            <select
              data-testid="queue-retry-delay"
              value={q?.retryBaseDelaySec ?? 5}
              onChange={(e) => patchQueue({ retryBaseDelaySec: Number(e.target.value) })}
            >
              {withCurrent(DELAY_PRESETS, q?.retryBaseDelaySec ?? 5).map((v) => (
                <option key={v} value={v}>{v}s</option>
              ))}
            </select>
          </label>
        </div>

        <div className={styles.list}>
          {rows.active.length === 0 && rows.finished.length === 0 ? (
            <p className={styles.empty}>{t('queue.empty')}</p>
          ) : null}

          {rows.active.map((job) => {
            const pct = job.totalPages > 0 ? Math.round((job.completedPages / job.totalPages) * 100) : 0;
            return (
              <div key={job.galleryId} className={styles.row} data-testid={`queue-job-${job.galleryId}`}>
                <button type="button" className={styles.rowTitle} onClick={() => openGallery(job.galleryId)}>
                  {job.title}
                </button>
                <span className={styles.pill}>{statusLabel(job)}</span>
                <span className={styles.meta}>
                  {t('library.downloads.progress', { done: job.completedPages, total: job.totalPages })}
                  {job.speedBps ? ` · ${formatBytes(job.speedBps)}/s` : ''}
                </span>
                <div className={styles.track}>
                  <div className={styles.fill} style={{ width: `${pct}%` }} />
                </div>
                {job.error ? <span className={styles.error}>{job.error}</span> : null}
                <div className={styles.rowActions}>
                  {TERMINAL.has(job.status) && job.status !== 'completed' ? (
                    <>
                      <button
                        type="button"
                        className={styles.action}
                        onClick={() => void window.desktop?.downloads.retry(job.galleryId)}
                      >
                        {t('library.downloads.retry')}
                      </button>
                      <button
                        type="button"
                        className={styles.action}
                        data-testid={`queue-remove-${job.galleryId}`}
                        onClick={() =>
                          void (async () => {
                            const desktop = window.desktop;
                            if (!desktop) return;
                            await desktop.downloads.remove(job.galleryId);
                            setJobs(await desktop.downloads.getActive());
                          })()
                        }
                      >
                        {t('library.downloads.remove')}
                      </button>
                    </>
                  ) : job.status !== 'completed' ? (
                    <>
                      <button
                        type="button"
                        className={styles.action}
                        onClick={() => void window.desktop?.downloads.cancel(job.galleryId)}
                      >
                        {t('library.downloads.cancel')}
                      </button>
                      <button
                        type="button"
                        className={styles.action}
                        data-testid={`queue-remove-${job.galleryId}`}
                        onClick={() =>
                          void (async () => {
                            const desktop = window.desktop;
                            if (!desktop) return;
                            await desktop.downloads.remove(job.galleryId);
                            setJobs(await desktop.downloads.getActive());
                          })()
                        }
                      >
                        {t('library.downloads.remove')}
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
            );
          })}

          {rows.finished.map((record) => (
            <div key={record.galleryId} className={styles.row} data-testid={`queue-done-${record.galleryId}`}>
              <button type="button" className={styles.rowTitle} onClick={() => openGallery(record.galleryId)}>
                {record.title}
              </button>
              <span className={styles.pill}>{t(STATUS_KEYS.completed)}</span>
              <span className={styles.meta}>
                {formatBytes(record.sizeBytes)} · {record.format}
              </span>
              <div className={styles.track}>
                <div className={styles.fill} style={{ width: '100%' }} />
              </div>
              <div className={styles.rowActions}>
                <button
                  type="button"
                  className={styles.action}
                  onClick={() => {
                    navigate({ name: 'reader', galleryId: record.galleryId, page: 1, offline: true });
                  }}
                >
                  {t('library.downloads.readOffline')}
                </button>
                <button
                  type="button"
                  className={styles.action}
                  onClick={() => void window.desktop?.downloads.openFolder(record.galleryId)}
                >
                  {t('library.downloads.openFolder')}
                </button>
                <button
                  type="button"
                  className={styles.action}
                  onClick={() => void window.desktop?.downloads.remove(record.galleryId)}
                >
                  {t('library.downloads.remove')}
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className={styles.footer}>
          <button
            type="button"
            className={styles.action}
            data-testid="queue-clear-done"
            disabled={!jobs.some((j) => TERMINAL.has(j.status))}
            onClick={() => void window.desktop?.downloads.clearFinished().then(setJobs)}
          >
            {t('queue.clearDone')}
          </button>
        </div>
    </section>
  );
}

/**
 * Offline download service.
 *
 * Downloads a gallery's pages to disk as either a folder of images or a CBZ
 * archive, then serves them back for offline reading.
 *
 * Behaviours that are easy to break and matter:
 *
 *  - **Mirror fallthrough.** Every fetch walks the full mirror list before
 *    failing, so one dead mirror is not a failed download.
 *  - **Shared token-bucket throttle.** Concurrency is applied inside a job
 *    *and* across jobs; the pacing state is shared, otherwise N parallel jobs
 *    would each honour the limit independently and blow past it.
 *  - **Exponential backoff with a cap.** Retries back off `baseDelay * 2^n` and
 *    stop at `maxRetries`, reporting `nextRetryAt` so the UI can show a
 *    countdown rather than appearing hung.
 *  - **Cancellation is cooperative and prompt.** Workers check between pages,
 *    and a pending retry timer is cleared so a cancelled job cannot resurrect.
 *  - **Packing is off the main thread.** CBZ creation is CPU-bound; see
 *    `workers/cbzWorker.ts`.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

import { getImageMirrorUrls, getThumbMirrorUrls } from '../../shared/cdn';
import type { NhCdnConfig, DownloadedGallery, DownloadProgress, DownloadFormat, NhGalleryDetail } from '../../shared/types';
import { listCbzImageEntries } from './cbzReader';
import type { CbzEntry } from './cbzWriter';
import type { AuthFetch } from './nhentaiClient';
import type { AppDirectories } from './appDirectories';
import { getPlatform } from '../platform';

// ── Narrow dependency contracts ───────────────────────────────────────────
// Declared structurally so this service is testable without Electron and
// without the concrete client/auth implementations.

export interface DownloadSession {
  fetch: AuthFetch;
}

export interface DownloadAuth {
  getSession(): DownloadSession;
}

export interface DownloadClient {
  getCdn(): Promise<NhCdnConfig>;
}

export interface DownloadSettingsSource {
  dirs: AppDirectories;
  getSettings(): {
    downloadFormat: DownloadFormat;
    downloadDir: string;
    downloadQueue: {
      maxConcurrency: number;
      throttleKbps: number;
      maxRetries: number;
      retryBaseDelaySec: number;
    };
  };
  getLibrary(): { downloads: DownloadedGallery[] };
  upsertDownload(record: DownloadedGallery): unknown;
}

/**
 * Archive creation strategy.
 *
 * Defaults to the worker-backed packer. Injectable so tests can pack
 * synchronously without a compiled worker on disk, and so the strategy can
 * change without touching download logic.
 */
export type CbzPacker = (outputPath: string, entries: CbzEntry[]) => Promise<number>;

// ── Constants ─────────────────────────────────────────────────────────────

/** Pages fetched in parallel within a single job. */
const PAGE_CONCURRENCY = 3;
/** Hard bounds on total parallel jobs, regardless of what settings say. */
const MIN_JOBS = 1;
const MAX_JOBS = 4;
/** Longest a single throttle pause may last, so a huge page cannot stall us. */
const THROTTLE_MAX_WAIT_MS = 10_000;

// ── Small helpers ─────────────────────────────────────────────────────────

/**
 * Make a string safe as a path segment **for the current OS**.
 *
 * Deliberately delegated to the platform adapter: Windows, macOS and Linux
 * have genuinely different rules (reserved device names and trailing dots on
 * Windows, `:` on macOS, only `/` on Linux), and applying one rule set
 * everywhere is either unsafe or mangles names unnecessarily.
 *
 * For a name that must remain valid if the folder is copied to another
 * machine, use `portableFileName` from `../platform` instead.
 */
export function sanitizeFileName(input: string): string {
  return getPlatform().sanitizeFileName(input);
}

/** Extract a usable image extension from a CDN-relative path. */
export function getExtFromPath(relPath: string): string {
  const clean = relPath.split('?')[0];
  const match = clean.match(/\.(webp|jpg|jpeg|png|gif)$/i);
  return match ? match[1].toLowerCase() : 'webp';
}

/** Zero-padded page filename, so lexical order matches reading order. */
export function pageFileName(pageNumber: number, ext: string): string {
  return `${String(pageNumber).padStart(4, '0')}.${ext}`;
}

// ── Job bookkeeping ──────────────────────────────────────────────────────

interface DownloadJob {
  gallery: NhGalleryDetail;
  format: DownloadFormat;
  progress: DownloadProgress;
  cancelled: boolean;
  retryTimer?: NodeJS.Timeout;
}

export class DownloadService {
  private readonly auth: DownloadAuth;
  private readonly client: DownloadClient;
  private readonly store: DownloadSettingsSource;
  private readonly onProgress?: (p: DownloadProgress) => void;
  private readonly packer: CbzPacker;

  private readonly jobs = new Map<number, DownloadJob>();
  private pendingQueue: number[] = [];
  private readonly runningIds = new Set<number>();

  /** Resolvers awaiting quiescence — see `waitForIdle`. */
  private idleResolvers: Array<() => void> = [];

  /**
   * Shared non-blocking pacing slot across all active workers.
   * See `applyThrottle` — this must be shared, not per-job.
   */
  private nextSlotAt = 0;

  constructor(
    auth: DownloadAuth,
    client: DownloadClient,
    store: DownloadSettingsSource,
    onProgress?: (p: DownloadProgress) => void,
    packer: CbzPacker = packCbzInWorker
  ) {
    this.auth = auth;
    this.client = client;
    this.store = store;
    this.onProgress = onProgress;
    this.packer = packer;
  }

  // ── Queue control ───────────────────────────────────────────────────────

  getActive(): DownloadProgress[] {
    return Array.from(this.jobs.values()).map((j) => ({ ...j.progress }));
  }

  /** Drop jobs that have finished, failed or been cancelled. */
  clearFinished(): DownloadProgress[] {
    for (const [id, job] of this.jobs.entries()) {
      const { status } = job.progress;
      if (status === 'completed' || status === 'cancelled' || status === 'error') {
        if (job.retryTimer) clearTimeout(job.retryTimer);
        this.jobs.delete(id);
      }
    }
    return this.getActive();
  }

  cancel(galleryId: number): void {
    const job = this.jobs.get(galleryId);
    if (!job) return;

    job.cancelled = true;
    // A pending retry must not resurrect a cancelled job.
    if (job.retryTimer) {
      clearTimeout(job.retryTimer);
      job.retryTimer = undefined;
    }
    this.pendingQueue = this.pendingQueue.filter((id) => id !== galleryId);

    job.progress.status = 'cancelled';
    job.progress.speedBps = 0;
    job.progress.nextRetryAt = undefined;
    this.onProgress?.({ ...job.progress });

    this.pumpQueue();
  }

  retry(galleryId: number): void {
    const job = this.jobs.get(galleryId);
    if (!job) return;

    if (job.retryTimer) {
      clearTimeout(job.retryTimer);
      job.retryTimer = undefined;
    }
    // Already in flight — a second attempt would double-write output.
    if (this.runningIds.has(galleryId)) return;

    job.cancelled = false;
    job.progress.status = 'queued';
    job.progress.error = undefined;
    job.progress.nextRetryAt = undefined;
    job.progress.completedPages = 0;
    this.onProgress?.({ ...job.progress });

    if (!this.pendingQueue.includes(galleryId)) this.pendingQueue.push(galleryId);
    this.pumpQueue();
  }

  /** Start (or restart) a download. No-op if one is already in flight. */
  async startDownload(gallery: NhGalleryDetail, requestedFormat?: DownloadFormat): Promise<void> {
    const existing = this.jobs.get(gallery.id);
    if (
      existing &&
      (existing.progress.status === 'queued' ||
        existing.progress.status === 'downloading' ||
        existing.progress.status === 'packing' ||
        existing.progress.status === 'retrying')
    ) {
      return;
    }

    const settings = this.store.getSettings();
    const format = requestedFormat || settings.downloadFormat || 'cbz';
    const maxRetries = settings.downloadQueue?.maxRetries ?? 3;
    const title = gallery.title.pretty || gallery.title.english || `Gallery ${gallery.id}`;

    const job: DownloadJob = {
      gallery,
      format,
      cancelled: false,
      progress: {
        galleryId: gallery.id,
        title,
        totalPages: gallery.pages.length,
        completedPages: 0,
        status: 'queued',
        format,
        speedBps: 0,
        retryCount: 0,
        maxRetries,
      },
    };

    this.jobs.set(gallery.id, job);
    this.onProgress?.({ ...job.progress });
    if (!this.pendingQueue.includes(gallery.id)) this.pendingQueue.push(gallery.id);
    this.pumpQueue();
  }

  private pumpQueue(): void {
    const configured = this.store.getSettings().downloadQueue?.maxConcurrency ?? 2;
    const maxConcurrent = Math.max(MIN_JOBS, Math.min(MAX_JOBS, configured));

    while (this.runningIds.size < maxConcurrent && this.pendingQueue.length > 0) {
      const nextId = this.pendingQueue.shift();
      if (nextId === undefined) break;

      const job = this.jobs.get(nextId);
      if (!job || job.cancelled) continue;

      this.runningIds.add(nextId);
      void this.executeJob(job).finally(() => {
        this.runningIds.delete(nextId);
        this.pumpQueue();
        this.settleIfIdle();
      });
    }

    // A pump that found nothing to run may have just gone idle.
    this.settleIfIdle();
  }

  /**
   * Resolve when nothing is queued or running.
   *
   * Needed for clean shutdown (don't quit mid-write) and for deterministic
   * sequencing in tests.
   */
  waitForIdle(): Promise<void> {
    if (this.runningIds.size === 0 && this.pendingQueue.length === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleResolvers.push(resolve));
  }

  private settleIfIdle(): void {
    if (this.runningIds.size > 0 || this.pendingQueue.length > 0) return;
    const pending = this.idleResolvers;
    this.idleResolvers = [];
    for (const resolve of pending) resolve();
  }

  // ── Networking ──────────────────────────────────────────────────────────

  /**
   * Wait long enough to honour the configured rate limit.
   *
   * The pacing slot is shared across workers: without that, each concurrent
   * downloader would honour the limit separately and the aggregate would be N×
   * the intended rate.
   */
  private async applyThrottle(bytesTransferred: number): Promise<void> {
    const kbps = this.store.getSettings().downloadQueue?.throttleKbps ?? 0;
    if (kbps <= 0 || bytesTransferred <= 0) return;

    const bytesPerSecond = kbps * 1024;
    const costMs = (bytesTransferred / bytesPerSecond) * 1000;
    const now = Date.now();
    const waitUntil = Math.max(now, this.nextSlotAt) + costMs;
    this.nextSlotAt = waitUntil;

    const delay = waitUntil - now;
    if (delay > 15) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(delay, THROTTLE_MAX_WAIT_MS)));
    }
  }

  /** Try each mirror in order; only fail when all of them have. */
  private async fetchWithMirrors(urls: string[]): Promise<Buffer> {
    const { fetch } = this.auth.getSession();
    let lastError: unknown = new Error('No mirror URLs provided');

    for (const url of urls) {
      try {
        const res = await fetch(url, { headers: { Referer: 'https://nhentai.net/' } });
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          await this.applyThrottle(buf.length);
          return buf;
        }
        lastError = new Error(`HTTP ${res.status} from ${url}`);
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  }

  // ── Execution ───────────────────────────────────────────────────────────

  private async executeJob(job: DownloadJob): Promise<void> {
    const { gallery, format, progress } = job;
    const settings = this.store.getSettings();
    const baseDir = settings.downloadDir || this.store.dirs.downloadsDir;
    await fsp.mkdir(baseDir, { recursive: true });

    const safeTitle = sanitizeFileName(progress.title) || `gallery-${gallery.id}`;
    const folderName = `[${gallery.id}] ${safeTitle}`;
    const targetFolder = path.join(baseDir, folderName);

    progress.status = 'downloading';
    progress.completedPages = 0;
    progress.error = undefined;
    progress.nextRetryAt = undefined;
    this.onProgress?.({ ...progress });

    const startedAt = Date.now();
    let totalSize = 0;

    try {
      const cdn = await this.client.getCdn();
      if (format === 'folder') await fsp.mkdir(targetFolder, { recursive: true });

      // Cover art is best-effort — a failure here must not fail the download.
      const coversDir = path.join(this.store.dirs.dataDir, 'Covers');
      await fsp.mkdir(coversDir, { recursive: true });
      const coverExt = getExtFromPath(gallery.thumbnail.path);
      const coverFile = path.join(coversDir, `${gallery.id}.${coverExt}`);
      try {
        const coverBuf = await this.fetchWithMirrors(
          getThumbMirrorUrls(gallery.thumbnail.path, gallery.id, cdn)
        );
        await fsp.writeFile(coverFile, coverBuf);
      } catch {
        /* non-fatal */
      }

      const pages = [...gallery.pages];
      const results = new Array<CbzEntry | undefined>(pages.length);
      let cursor = 0;

      // A fixed pool of page fetchers sharing a cursor. Writing `results[idx]`
      // keeps pages in order regardless of which fetch finishes first.
      const fetchPage = async (): Promise<void> => {
        while (cursor < pages.length) {
          if (job.cancelled) return;

          const idx = cursor++;
          const page = pages[idx];
          const ext = getExtFromPath(page.path);
          const fileName = pageFileName(page.number, ext);

          const buf = await this.fetchWithMirrors(
            getImageMirrorUrls(page.path, gallery.id, cdn)
          );
          if (job.cancelled) return;

          if (format === 'folder') {
            await fsp.writeFile(path.join(targetFolder, fileName), buf);
          } else {
            results[idx] = { name: fileName, data: buf };
          }

          totalSize += buf.length;
          progress.completedPages++;
          const elapsedSec = Math.max(0.2, (Date.now() - startedAt) / 1000);
          progress.speedBps = Math.round(totalSize / elapsedSec);
          this.onProgress?.({ ...progress });
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(PAGE_CONCURRENCY, pages.length) }, () => fetchPage())
      );
      if (job.cancelled) return;

      let outputPath = targetFolder;
      if (format === 'cbz') {
        progress.status = 'packing';
        progress.speedBps = 0;
        this.onProgress?.({ ...progress });

        outputPath = path.join(baseDir, `${folderName}.cbz`);
        const entries = results.filter((r): r is CbzEntry => Boolean(r));
        totalSize = await this.packer(outputPath, entries);
      } else {
        // Folder downloads carry their own metadata so they remain usable
        // without the original API response.
        await fsp.writeFile(
          path.join(targetFolder, 'metadata.json'),
          JSON.stringify(
            {
              id: gallery.id,
              title: gallery.title,
              num_pages: gallery.num_pages,
              tags: gallery.tags,
              downloadedAt: new Date().toISOString(),
            },
            null,
            2
          ),
          'utf8'
        );
      }

      this.store.upsertDownload({
        galleryId: gallery.id,
        title: progress.title,
        numPages: gallery.pages.length,
        format,
        outputPath,
        coverPath: coverFile,
        downloadedAt: Date.now(),
        sizeBytes: totalSize,
      });

      progress.status = 'completed';
      progress.speedBps = 0;
      progress.outputPath = outputPath;
      this.onProgress?.({ ...progress });
    } catch (err) {
      if (job.cancelled) return;
      this.handleFailure(job, err instanceof Error ? err.message : String(err));
    }
  }

  /** Apply the retry policy: exponential backoff up to `maxRetries`. */
  private handleFailure(job: DownloadJob, errorMessage: string): void {
    const { gallery, progress } = job;
    const queueConfig = this.store.getSettings().downloadQueue;
    const maxRetries = queueConfig?.maxRetries ?? 3;
    const baseDelaySec = Math.max(2, queueConfig?.retryBaseDelaySec ?? 5);
    const nextAttempt = (progress.retryCount ?? 0) + 1;

    if (nextAttempt > maxRetries) {
      progress.status = 'error';
      progress.speedBps = 0;
      progress.error = errorMessage;
      progress.nextRetryAt = undefined;
      this.onProgress?.({ ...progress });
      return;
    }

    const delayMs = baseDelaySec * Math.pow(2, nextAttempt - 1) * 1000;
    progress.retryCount = nextAttempt;
    progress.maxRetries = maxRetries;
    progress.status = 'retrying';
    progress.speedBps = 0;
    progress.error = errorMessage;
    progress.nextRetryAt = Date.now() + delayMs;
    this.onProgress?.({ ...progress });

    job.retryTimer = setTimeout(() => {
      job.retryTimer = undefined;
      if (job.cancelled) return;
      progress.status = 'queued';
      progress.nextRetryAt = undefined;
      this.onProgress?.({ ...progress });
      if (!this.pendingQueue.includes(gallery.id)) this.pendingQueue.push(gallery.id);
      this.pumpQueue();
    }, delayMs);
  }

  // ── Offline playback ────────────────────────────────────────────────────

  /**
   * Locally playable page URLs for both folders and CBZ archives.
   *
   * CBZ pages stream straight out of the archive over `nh-local://cbz/…` —
   * nothing is extracted to disk.
   */
  async listOfflinePages(galleryId: number): Promise<string[]> {
    const record = this.store.getLibrary().downloads.find((d) => d.galleryId === galleryId);
    if (!record || !fs.existsSync(record.outputPath)) return [];

    if (record.format === 'cbz') {
      const entries = await listCbzImageEntries(record.outputPath);
      const encodedArchive = encodeURIComponent(record.outputPath);
      return entries.map(
        (entry) => `nh-local://cbz/${encodedArchive}?entry=${encodeURIComponent(entry)}`
      );
    }

    const files = (await fsp.readdir(record.outputPath))
      .filter((f) => /\.(webp|jpg|jpeg|png|gif|avif)$/i.test(f))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
    return files.map((f) => `nh-local://page/${encodeURIComponent(path.join(record.outputPath, f))}`);
  }

  /**
   * Synthesise a complete gallery object from what is on disk, so the reader
   * can open a downloaded gallery with no network access at all.
   */
  async openOfflineGallery(galleryId: number): Promise<NhGalleryDetail | null> {
    const record = this.store.getLibrary().downloads.find((d) => d.galleryId === galleryId);
    if (!record || !fs.existsSync(record.outputPath)) return null;

    const pageUrls = await this.listOfflinePages(galleryId);
    if (pageUrls.length === 0) return null;

    const coverUrl =
      record.coverPath && fs.existsSync(record.coverPath)
        ? `nh-local://page/${encodeURIComponent(record.coverPath)}`
        : pageUrls[0];

    return {
      id: record.galleryId,
      media_id: String(record.galleryId),
      title: { english: record.title, japanese: null, pretty: record.title },
      cover: { path: coverUrl, width: 350, height: 500 },
      thumbnail: { path: coverUrl, width: 250, height: 350 },
      scanlator: record.format === 'cbz' ? 'Offline CBZ' : 'Offline Folder',
      upload_date: Math.floor(record.downloadedAt / 1000),
      tags: [],
      num_pages: pageUrls.length,
      num_favorites: 0,
      pages: pageUrls.map((url, i) => ({
        number: i + 1,
        path: url,
        width: 1200,
        height: 1700,
        thumbnail: url,
        thumbnail_width: 250,
        thumbnail_height: 350,
        imageUrl: url,
        thumbUrl: url,
      })),
      coverUrl,
      thumbnailUrl: coverUrl,
    };
  }
}

// ── Worker bridge ─────────────────────────────────────────────────────────

function packCbzInWorker(outputPath: string, entries: CbzEntry[]): Promise<number> {
  return new Promise((resolve, reject) => {
    const workerPath = path.join(__dirname, '..', 'workers', 'cbzWorker.js');
    const worker = new Worker(workerPath, {
      workerData: {
        outputPath,
        entries: entries.map((e) => ({ name: e.name, data: e.data })),
      },
    });

    worker.on('message', (msg: { ok: boolean; bytes?: number; error?: string }) => {
      if (msg.ok) resolve(msg.bytes ?? 0);
      else reject(new Error(msg.error ?? 'CBZ worker packing failed'));
    });
    worker.on('error', reject);
    worker.on('exit', (code) => {
      if (code !== 0) reject(new Error(`CBZ worker exited with code ${code}`));
    });
  });
}

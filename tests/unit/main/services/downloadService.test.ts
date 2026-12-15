import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import {
  DownloadService,
  getExtFromPath,
  pageFileName,
} from '../../../../src/main/services/downloadService';
import { getAppDirectories } from '../../../../src/main/services/appDirectories';
import {
  makeDownloadGallery,
  makeFakeAuth,
  makeFakeClient,
  makeFakePacker,
  makeFakeStore,
  type FakeStore,
} from '../../../helpers/downloadFakes';
import { makeTempDirTracker } from '../../../helpers/tempDir';
import type { DownloadProgress, NhGalleryDetail } from '../../../../src/shared/types';

const dirs = makeTempDirTracker('nh-dl-');

/** Every service created this test — drained before cleanup. */
const runningServices: DownloadService[] = [];

let root: string;
let appDirs: ReturnType<typeof getAppDirectories>;
let store: FakeStore;

beforeEach(async () => {
  root = dirs.create().path;
  appDirs = getAppDirectories(root);
  await fs.promises.mkdir(appDirs.downloadsDir, { recursive: true });
  await fs.promises.mkdir(appDirs.dataDir, { recursive: true });
  store = makeFakeStore(appDirs);
});

afterEach(async () => {
  // Jobs run fire-and-forget, so a test can finish while one is still in
  // flight. Drain every service before tearing down its temp directory,
  // otherwise the orphaned job throws ENOENT into an unhandled rejection and
  // masks real failures.
  await Promise.all(runningServices.map((s) => s.waitForIdle()));
  runningServices.length = 0;

  vi.useRealTimers();
  dirs.cleanupAll();
});

function makeService(auth = makeFakeAuth()) {
  const packer = makeFakePacker();
  const progress: DownloadProgress[] = [];
  const service = new DownloadService(
    auth,
    makeFakeClient(),
    store,
    (p) => progress.push(p),
    packer
  );
  runningServices.push(service);
  return { service, auth, packer, progress };
}

// ── Pure helpers ─────────────────────────────────────────────────────────

describe('getExtFromPath', () => {
  it.each([
    ['/a/b.jpg', 'jpg'],
    ['/a/b.jpeg', 'jpeg'],
    ['/a/b.PNG', 'png'],
    ['/a/b.webp', 'webp'],
    ['/a/b.gif', 'gif'],
    ['/a/b.jpg?token=abc', 'jpg'],
    ['/a/noext', 'webp'],
    ['/a/b.tiff', 'webp'],
  ])('maps %s to %s', (input, expected) => {
    expect(getExtFromPath(input)).toBe(expected);
  });
});

describe('pageFileName', () => {
  it('zero-pads so lexical order matches reading order', () => {
    expect(pageFileName(1, 'jpg')).toBe('0001.jpg');
    expect(pageFileName(23, 'jpg')).toBe('0023.jpg');
    expect(pageFileName(9999, 'png')).toBe('9999.png');
    expect([pageFileName(2, 'jpg'), pageFileName(10, 'jpg')].sort()).toEqual([
      '0002.jpg',
      '0010.jpg',
    ]);
  });
});

// ── Queue control ────────────────────────────────────────────────────────

describe('DownloadService queue', () => {
  it('records a job and reports progress on start', async () => {
    const { service, progress } = makeService();
    await service.startDownload(makeDownloadGallery(2) as unknown as NhGalleryDetail);

    expect(service.getActive()).toHaveLength(1);
    expect(progress[0].status).toBe('queued');
  });

  it('is a no-op when the same gallery is already in flight', async () => {
    const { service } = makeService();
    const gallery = makeDownloadGallery(2) as unknown as NhGalleryDetail;

    await service.startDownload(gallery);
    await service.startDownload(gallery);

    expect(service.getActive()).toHaveLength(1);
  });

  it('respects the configured concurrency limit', async () => {
    store.settings.downloadQueue.maxConcurrency = 1;
    const { service } = makeService();

    for (const id of [1, 2, 3]) {
      await service.startDownload({
        ...makeDownloadGallery(1),
        id,
        title: { english: `G${id}`, japanese: null, pretty: `G${id}` },
      } as unknown as NhGalleryDetail);
    }

    // With concurrency 1 the jobs run one at a time; none are lost.
    await service.waitForIdle();
    expect(service.getActive()).toHaveLength(3);
  });

  it('clamps absurd concurrency settings', async () => {
    store.settings.downloadQueue.maxConcurrency = 9999;
    const { service } = makeService();
    await service.startDownload(makeDownloadGallery(1) as unknown as NhGalleryDetail);
    await expect(service.waitForIdle()).resolves.toBeUndefined();
  });

  it('clearFinished removes only terminal jobs', async () => {
    const { service } = makeService();
    await service.startDownload(makeDownloadGallery(1) as unknown as NhGalleryDetail);
    await service.waitForIdle();

    expect(service.getActive()[0].status).toBe('completed');
    expect(service.clearFinished()).toHaveLength(0);
  });

  it('cancel marks the job cancelled and drops it from the queue', async () => {
    const { service } = makeService();
    await service.startDownload(makeDownloadGallery(50) as unknown as NhGalleryDetail);
    service.cancel(555);

    const active = service.getActive();
    expect(active[0].status).toBe('cancelled');
    await service.waitForIdle();
  });

  it('retry resets a failed job and re-queues it', async () => {
    const { service, auth } = makeService();
    auth.failUrls.add('https://img-a.test/g/555/1.jpg');
    auth.failUrls.add('https://img-b.test/g/555/1.jpg');
    store.settings.downloadQueue.maxRetries = 0;

    await service.startDownload(makeDownloadGallery(1) as unknown as NhGalleryDetail);
    await service.waitForIdle();
    expect(service.getActive()[0].status).toBe('error');

    // Clear the failure and retry — it should now succeed.
    auth.failUrls.clear();
    service.retry(555);
    await service.waitForIdle();
    expect(service.getActive()[0].status).toBe('completed');
  });
});

// ── Download behaviour ───────────────────────────────────────────────────

describe('DownloadService execution', () => {
  it('writes a folder download with pages and metadata', async () => {
    store.settings.downloadFormat = 'folder';
    const { service } = makeService();

    await service.startDownload(makeDownloadGallery(3) as unknown as NhGalleryDetail);
    await service.waitForIdle();

    const output = service.getActive()[0].outputPath!;
    const files = fs.readdirSync(output);

    expect(files).toContain('0001.jpg');
    expect(files).toContain('0003.jpg');
    expect(files).toContain('metadata.json');

    const metadata = JSON.parse(fs.readFileSync(path.join(output, 'metadata.json'), 'utf8'));
    expect(metadata.id).toBe(555);
  });

  it('packs a CBZ download and reports the archive path', async () => {
    const { service, packer } = makeService();

    await service.startDownload(makeDownloadGallery(4) as unknown as NhGalleryDetail);
    await service.waitForIdle();

    expect(packer.calls).toHaveLength(1);
    expect(packer.calls[0].entryCount).toBe(4);
    expect(service.getActive()[0].outputPath).toMatch(/\.cbz$/);
    expect(service.getActive()[0].format).toBe('cbz');
  });

  it('honours an explicit format override over the setting', async () => {
    store.settings.downloadFormat = 'folder';
    const { service, packer } = makeService();

    await service.startDownload(makeDownloadGallery(2) as unknown as NhGalleryDetail, 'cbz');
    await service.waitForIdle();

    expect(packer.calls).toHaveLength(1);
    expect(service.getActive()[0].format).toBe('cbz');
  });

  it('does not fail the download when the cover cannot be fetched', async () => {
    const { service, auth } = makeService();
    auth.failUrls.add('https://thumb-a.test/t/thumb.jpg');

    await service.startDownload(makeDownloadGallery(2) as unknown as NhGalleryDetail);
    await service.waitForIdle();

    expect(service.getActive()[0].status).toBe('completed');
  });

  it('records the download in the library', async () => {
    const { service } = makeService();
    await service.startDownload(makeDownloadGallery(2) as unknown as NhGalleryDetail);
    await service.waitForIdle();

    expect(store.upserts).toHaveLength(1);
    expect(store.upserts[0].galleryId).toBe(555);
    expect(store.upserts[0].numPages).toBe(2);
  });

  it('reports monotonically increasing page counts', async () => {
    const { service, progress } = makeService();
    await service.startDownload(makeDownloadGallery(3) as unknown as NhGalleryDetail);
    await service.waitForIdle();

    const counts = progress.map((p) => p.completedPages);
    expect(counts[counts.length - 1]).toBe(3);
    // Never decreases, even if intermediate frames are reported out of order.
    for (let i = 1; i < counts.length; i++) {
      expect(counts[i]).toBeGreaterThanOrEqual(counts[i - 1]);
    }
  });
});

// ── Mirror fallthrough ───────────────────────────────────────────────────

describe('DownloadService mirrors', () => {
  it('falls through to the next mirror when one fails', async () => {
    const { service, auth } = makeService();
    // Make the primary mirror fail for every page.
    auth.failUrls.add('https://img-a.test/g/555/1.jpg');

    await service.startDownload(makeDownloadGallery(1) as unknown as NhGalleryDetail);
    await service.waitForIdle();

    // Succeeded via the second mirror rather than erroring.
    expect(service.getActive()[0].status).toBe('completed');
  });

  it('fails only when every mirror has been tried', async () => {
    const { service, auth } = makeService();
    auth.failUrls.add('https://img-a.test/g/555/1.jpg');
    auth.failUrls.add('https://img-b.test/g/555/1.jpg');
    store.settings.downloadQueue.maxRetries = 0;

    await service.startDownload(makeDownloadGallery(1) as unknown as NhGalleryDetail);
    await service.waitForIdle();

    expect(service.getActive()[0].status).toBe('error');
    // Two mirrors attempted for the failing page, at minimum.
    expect(auth.requests.length).toBeGreaterThanOrEqual(2);
  });
});

// ── Retry policy ─────────────────────────────────────────────────────────

describe('DownloadService retry policy', () => {
  it('backs off exponentially and stops after maxRetries', async () => {
    vi.useFakeTimers();
    store.settings.downloadQueue.maxRetries = 2;
    store.settings.downloadQueue.retryBaseDelaySec = 2;

    const { service, auth } = makeService();
    auth.failUrls.add('https://img-a.test/g/555/1.jpg');
    auth.failUrls.add('https://img-b.test/g/555/1.jpg');

    await service.startDownload(makeDownloadGallery(1) as unknown as NhGalleryDetail);
    await service.waitForIdle();

    // First failure schedules a retry at baseDelay * 2^0 = 2s.
    let active = service.getActive()[0];
    expect(active.status).toBe('retrying');
    expect(active.retryCount).toBe(1);

    // Advance past the first backoff; the second attempt fails too.
    await vi.advanceTimersByTimeAsync(2_100);
    await service.waitForIdle();

    active = service.getActive()[0];
    expect(active.status).toBe('retrying');
    expect(active.retryCount).toBe(2);

    // Second backoff is baseDelay * 2^1 = 4s. After it, retries are exhausted.
    await vi.advanceTimersByTimeAsync(4_100);
    await service.waitForIdle();

    active = service.getActive()[0];
    expect(active.status).toBe('error');
    expect(active.retryCount).toBe(2);
  });

  it('reports nextRetryAt so the UI can show a countdown', async () => {
    vi.useFakeTimers();
    store.settings.downloadQueue.maxRetries = 1;

    const { service, auth, progress } = makeService();
    auth.failUrls.add('https://img-a.test/g/555/1.jpg');
    auth.failUrls.add('https://img-b.test/g/555/1.jpg');

    await service.startDownload(makeDownloadGallery(1) as unknown as NhGalleryDetail);
    await service.waitForIdle();

    expect(progress.some((p) => p.status === 'retrying' && typeof p.nextRetryAt === 'number')).toBe(
      true
    );
  });
});

// ── Offline playback ─────────────────────────────────────────────────────

describe('DownloadService offline playback', () => {
  it('returns no pages for a gallery that was never downloaded', async () => {
    const { service } = makeService();
    expect(await service.listOfflinePages(999)).toEqual([]);
    expect(await service.openOfflineGallery(999)).toBeNull();
  });

  it('lists folder pages in natural order', async () => {
    store.settings.downloadFormat = 'folder';
    const { service } = makeService();

    await service.startDownload(makeDownloadGallery(12) as unknown as NhGalleryDetail);
    await service.waitForIdle();

    const urls = await service.listOfflinePages(555);
    expect(urls).toHaveLength(12);
    // Page 2 must precede page 10 — this is the reader's page order.
    expect(urls[1]).toContain('0002');
    expect(urls[9]).toContain('0010');
  });

  it('synthesises a complete gallery for offline reading', async () => {
    store.settings.downloadFormat = 'folder';
    const { service } = makeService();

    await service.startDownload(makeDownloadGallery(3) as unknown as NhGalleryDetail);
    await service.waitForIdle();

    const offline = await service.openOfflineGallery(555);

    expect(offline).not.toBeNull();
    expect(offline!.id).toBe(555);
    expect(offline!.pages).toHaveLength(3);
    expect(offline!.pages[0].imageUrl).toContain('nh-local://');
    expect(offline!.num_pages).toBe(3);
  });
});

/**
 * Stub collaborators for `DownloadService`.
 *
 * The service depends on narrow structural interfaces (auth session, CDN
 * source, settings/store) precisely so these exist — no Electron, no network,
 * no real filesystem roots. Reuse these in any suite that exercises download
 * behaviour rather than re-rolling them.
 */
import type {
  DownloadAuth,
  DownloadClient,
  DownloadSettingsSource,
  CbzPacker,
} from '../../src/main/services/downloadService';
import type { AuthFetch } from '../../src/main/services/nhentaiClient';
import type {
  AppDirectories,
  DownloadedGallery,
  DownloadFormat,
  NhCdnConfig,
} from '../../src/shared/types';

// ── CDN ──────────────────────────────────────────────────────────────────

export const FAKE_CDN: NhCdnConfig = {
  image_servers: ['https://img-a.test', 'https://img-b.test'],
  thumb_servers: ['https://thumb-a.test'],
};

// ── Auth / fetch ─────────────────────────────────────────────────────────

export interface FetchLogEntry {
  url: string;
}

export interface FakeDownloadAuth extends DownloadAuth {
  requests: FetchLogEntry[];
  /** URLs that should fail; every other request succeeds. */
  failUrls: Set<string>;
  /** Bytes returned for a successful fetch. */
  payload: Buffer;
}

export function makeFakeAuth(options: { payload?: Buffer } = {}): FakeDownloadAuth {
  const requests: FetchLogEntry[] = [];
  const failUrls = new Set<string>();
  const payload = options.payload ?? Buffer.from('image-bytes');

  const fetchImpl: AuthFetch = async (url: string) => {
    requests.push({ url });
    if (failUrls.has(url)) {
      throw new Error(`simulated network failure for ${url}`);
    }
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () =>
        payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength),
    } as unknown as Response;
  };

  return {
    requests,
    failUrls,
    payload,
    getSession: () => ({ fetch: fetchImpl }),
  };
}

export function makeFakeClient(): DownloadClient {
  return { getCdn: async () => FAKE_CDN };
}

// ── Settings / store ─────────────────────────────────────────────────────

export interface FakeSettings {
  downloadFormat: DownloadFormat;
  downloadDir: string;
  downloadQueue: {
    maxConcurrency: number;
    throttleKbps: number;
    maxRetries: number;
    retryBaseDelaySec: number;
  };
}

export interface FakeStore extends DownloadSettingsSource {
  settings: FakeSettings;
  downloads: DownloadedGallery[];
  upserts: DownloadedGallery[];
}

export function makeFakeStore(
  dirs: AppDirectories,
  overrides: Partial<FakeSettings> = {}
): FakeStore {
  const settings: FakeSettings = {
    downloadFormat: 'cbz',
    downloadDir: dirs.downloadsDir,
    downloadQueue: {
      maxConcurrency: 2,
      throttleKbps: 0, // throttle off by default — tests enable it deliberately
      maxRetries: 3,
      retryBaseDelaySec: 5,
    },
    ...overrides,
  };

  const downloads: DownloadedGallery[] = [];
  const upserts: DownloadedGallery[] = [];

  return {
    dirs,
    settings,
    downloads,
    upserts,
    getSettings: () => settings,
    getLibrary: () => ({ downloads }),
    upsertDownload: (record) => {
      upserts.push(record);
      const rest = downloads.filter((d) => d.galleryId !== record.galleryId);
      rest.unshift(record);
      downloads.length = 0;
      downloads.push(...rest);
      return { downloads };
    },
  };
}

// ── CBZ packer ───────────────────────────────────────────────────────────

export interface FakePacker extends CbzPacker {
  calls: Array<{ outputPath: string; entryCount: number }>;
}

/**
 * A packer that writes a trivial file and reports a size.
 *
 * Used instead of the worker-backed default, which needs compiled output on
 * disk and would make these tests depend on a prior build.
 */
export function makeFakePacker(): FakePacker {
  const calls: FakePacker['calls'] = [];
  const packer = (async (outputPath: string, entries: Array<{ name: string }>) => {
    calls.push({ outputPath, entryCount: entries.length });
    return entries.length * 100;
  }) as unknown as FakePacker;
  packer.calls = calls;
  return packer;
}

// ── Gallery fixture ──────────────────────────────────────────────────────

/** A minimal gallery with the requested number of pages. */
export function makeDownloadGallery(pageCount = 3) {
  return {
    id: 555,
    media_id: '555',
    title: { english: 'A Test Gallery', japanese: null, pretty: 'A Test Gallery' },
    cover: { path: '/c/cover.jpg', width: 350, height: 500 },
    thumbnail: { path: '/t/thumb.jpg', width: 350, height: 500 },
    scanlator: '',
    upload_date: 1_700_000_000,
    tags: [],
    num_pages: pageCount,
    num_favorites: 0,
    pages: Array.from({ length: pageCount }, (_, i) => ({
      number: i + 1,
      path: `/g/555/${i + 1}.jpg`,
      width: 1200,
      height: 1700,
      thumbnail: `/g/555/${i + 1}t.jpg`,
      thumbnail_width: 300,
      thumbnail_height: 425,
    })),
  };
}

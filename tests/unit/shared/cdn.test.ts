import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CDN_CONFIG,
  enrichDetailUrls,
  enrichSummaryUrls,
  getImageMirrorUrls,
  getThumbMirrorUrls,
  joinServerPath,
  mirrorIndex,
  resolveImageUrl,
  resolveThumbUrl,
} from '@shared/cdn';
import { makeCdnConfig, makeDetail, makePage, makeSummary } from '../../helpers/fixtures';

describe('joinServerPath', () => {
  it('joins a server and a relative path with exactly one slash', () => {
    expect(joinServerPath('https://img.test', '/media/a.jpg')).toBe('https://img.test/media/a.jpg');
    expect(joinServerPath('https://img.test/', 'media/a.jpg')).toBe('https://img.test/media/a.jpg');
  });

  it('normalises repeated slashes on both sides', () => {
    expect(joinServerPath('https://img.test///', '///media/a.jpg')).toBe('https://img.test/media/a.jpg');
  });

  it('passes through a path that is already absolute', () => {
    expect(joinServerPath('https://img.test', 'https://other.test/x.jpg')).toBe('https://other.test/x.jpg');
    expect(joinServerPath('https://img.test', 'http://other.test/x.jpg')).toBe('http://other.test/x.jpg');
  });

  it('returns an empty string for an empty path', () => {
    expect(joinServerPath('https://img.test', '')).toBe('');
  });
});

describe('mirrorIndex', () => {
  it('is deterministic for a given gallery and attempt', () => {
    const a = mirrorIndex(42, 0, 4);
    const b = mirrorIndex(42, 0, 4);
    expect(a).toBe(b);
  });

  it('rotates through the pool as the attempt increases', () => {
    const first = mirrorIndex(10, 0, 3);
    const second = mirrorIndex(10, 1, 3);
    expect(second).toBe((first + 1) % 3);
  });

  it('wraps around the end of the pool', () => {
    expect(mirrorIndex(0, 3, 3)).toBe(0);
    expect(mirrorIndex(1, 5, 3)).toBe(0);
  });

  it('uses the absolute value of a negative gallery id', () => {
    expect(mirrorIndex(-10, 0, 4)).toBe(mirrorIndex(10, 0, 4));
  });

  it('returns 0 rather than dividing by zero when the pool is empty', () => {
    expect(mirrorIndex(7, 3, 0)).toBe(0);
  });
});

describe('resolveThumbUrl / resolveImageUrl', () => {
  const cdn = makeCdnConfig();

  it('draws thumbnails from the thumbnail pool and images from the image pool', () => {
    expect(resolveThumbUrl('/t/a.jpg', 1, cdn)).toContain('thumb-');
    expect(resolveUrlIsImage(resolveImageUrl('/i/a.jpg', 1, cdn))).toBe(true);
  });

  it('selects the mirror derived from the gallery id', () => {
    // galleryId 0, attempt 0 -> index 0 of a 3-server pool
    expect(resolveImageUrl('/a.jpg', 0, cdn)).toBe('https://img-a.test/a.jpg');
    expect(resolveImageUrl('/a.jpg', 1, cdn)).toBe('https://img-b.test/a.jpg');
  });

  it('walks mirrors via the attempt parameter', () => {
    const urls = [0, 1, 2].map((attempt) => resolveImageUrl('/a.jpg', 5, cdn, attempt));
    expect(new Set(urls).size).toBe(3);
  });

  it('falls back to the default pool when the config pool is empty', () => {
    const empty = { image_servers: [], thumb_servers: [] };
    expect(resolveImageUrl('/a.jpg', 0, empty)).toBe(
      `${DEFAULT_CDN_CONFIG.image_servers[0]}/a.jpg`
    );
    expect(resolveThumbUrl('/a.jpg', 0, empty)).toBe(
      `${DEFAULT_CDN_CONFIG.thumb_servers[0]}/a.jpg`
    );
  });

  it('uses DEFAULT_CDN_CONFIG when no config is supplied', () => {
    expect(resolveImageUrl('/a.jpg', 0)).toBe(`${DEFAULT_CDN_CONFIG.image_servers[0]}/a.jpg`);
  });
});

describe('getImageMirrorUrls / getThumbMirrorUrls', () => {
  const cdn = makeCdnConfig();

  it('returns one URL per mirror in the pool', () => {
    expect(getImageMirrorUrls('/a.jpg', 0, cdn)).toHaveLength(3);
    expect(getThumbMirrorUrls('/a.jpg', 0, cdn)).toHaveLength(2);
  });

  it('returns distinct URLs covering every mirror exactly once', () => {
    const urls = getImageMirrorUrls('/a.jpg', 0, cdn);
    expect(new Set(urls).size).toBe(3);
    for (const server of cdn.image_servers) {
      expect(urls.some((u) => u.startsWith(server))).toBe(true);
    }
  });
});

describe('enrichSummaryUrls', () => {
  const cdn = makeCdnConfig();

  it('attaches a resolved thumbnail URL', () => {
    const summary = makeSummary({ id: 0, thumbnail: '/t/cover.jpg' });
    const enriched = enrichSummaryUrls(summary, cdn);
    expect(enriched.thumbnailUrl).toBe('https://thumb-a.test/t/cover.jpg');
  });

  it('does not mutate the input object', () => {
    const summary = makeSummary();
    enrichSummaryUrls(summary, cdn);
    expect(summary.thumbnailUrl).toBeUndefined();
  });
});

describe('enrichDetailUrls', () => {
  const cdn = makeCdnConfig();

  it('resolves cover, thumbnail and every page', () => {
    const detail = makeDetail({
      id: 0,
      cover: { path: '/c/cover.jpg', width: 1, height: 1 },
      thumbnail: { path: '/t/thumb.jpg', width: 1, height: 1 },
      pages: [makePage({ number: 1, path: '/g/1.jpg', thumbnail: '/g/1t.jpg' })],
    });

    const enriched = enrichDetailUrls(detail, cdn);

    expect(enriched.coverUrl).toBe('https://thumb-a.test/c/cover.jpg');
    expect(enriched.thumbnailUrl).toBe('https://thumb-a.test/t/thumb.jpg');
    expect(enriched.pages[0].imageUrl).toBe('https://img-a.test/g/1.jpg');
    expect(enriched.pages[0].thumbUrl).toBe('https://thumb-a.test/g/1t.jpg');
  });

  it('enriches every page, not just the first', () => {
    const detail = makeDetail({
      id: 0,
      pages: [makePage({ number: 1 }), makePage({ number: 2 }), makePage({ number: 3 })],
    });
    const enriched = enrichDetailUrls(detail, cdn);
    expect(enriched.pages).toHaveLength(3);
    for (const page of enriched.pages) {
      expect(page.imageUrl).toBeDefined();
      expect(page.thumbUrl).toBeDefined();
    }
  });

  it('tolerates a gallery with no pages', () => {
    const detail = makeDetail({ pages: [] });
    expect(enrichDetailUrls(detail, cdn).pages).toEqual([]);
  });

  it('does not mutate the input object or its pages', () => {
    const detail = makeDetail({ id: 0 });
    enrichDetailUrls(detail, cdn);
    expect(detail.coverUrl).toBeUndefined();
    expect(detail.pages[0].imageUrl).toBeUndefined();
  });
});

/** Small local helper — keeps the pool assertion above readable. */
function resolveUrlIsImage(url: string): boolean {
  return url.startsWith('https://img-');
}

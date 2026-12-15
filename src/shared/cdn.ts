/**
 * CDN mirror resolution.
 *
 * The catalog returns *relative* image paths (`/media/...`), and the app is
 * responsible for deciding which mirror serves them. This module owns that
 * decision so mirror behaviour is consistent across the reader, thumbnails and
 * the offline downloader.
 *
 * **Mirror rotation** is deterministic rather than random: the starting server
 * is derived from the gallery id, so a given page consistently resolves to the
 * same mirror (helping HTTP caches and retry bookkeeping), while the `attempt`
 * parameter walks the remaining mirrors on failure.
 *
 * Isomorphic: no `electron`, no `node:*`, no DOM.
 */
import type { NhCdnConfig, NhGalleryDetail, NhGallerySummary } from './types';

/** Mirror pool used when the API has not supplied one, or supplied an empty list. */
export const DEFAULT_CDN_CONFIG: NhCdnConfig = {
  image_servers: [
    'https://i1.nhentai.net',
    'https://i2.nhentai.net',
    'https://i3.nhentai.net',
    'https://i4.nhentai.net',
  ],
  thumb_servers: [
    'https://t1.nhentai.net',
    'https://t2.nhentai.net',
    'https://t3.nhentai.net',
    'https://t4.nhentai.net',
  ],
};

/** Join a mirror base and a relative path without doubling slashes. */
export function joinServerPath(server: string, relPath: string): string {
  if (!relPath) return '';
  // Already absolute — leave it alone.
  if (/^https?:\/\//i.test(relPath)) return relPath;
  const cleanServer = server.replace(/\/+$/, '');
  const cleanPath = relPath.replace(/^\/+/, '');
  return `${cleanServer}/${cleanPath}`;
}

/**
 * Pick the mirror index for a gallery at a given attempt.
 * Deterministic: the same gallery and attempt always select the same server.
 */
export function mirrorIndex(galleryId: number, attempt: number, serverCount: number): number {
  if (serverCount <= 0) return 0;
  return (Math.abs(galleryId) + attempt) % serverCount;
}

/** Resolve a thumbnail URL against the thumbnail mirror pool. */
export function resolveThumbUrl(
  relPath: string,
  galleryId: number,
  cdn: NhCdnConfig = DEFAULT_CDN_CONFIG,
  attempt = 0
): string {
  const servers = cdn.thumb_servers.length > 0 ? cdn.thumb_servers : DEFAULT_CDN_CONFIG.thumb_servers;
  return joinServerPath(servers[mirrorIndex(galleryId, attempt, servers.length)], relPath);
}

/** Resolve a full-size image URL against the image mirror pool. */
export function resolveImageUrl(
  relPath: string,
  galleryId: number,
  cdn: NhCdnConfig = DEFAULT_CDN_CONFIG,
  attempt = 0
): string {
  const servers = cdn.image_servers.length > 0 ? cdn.image_servers : DEFAULT_CDN_CONFIG.image_servers;
  return joinServerPath(servers[mirrorIndex(galleryId, attempt, servers.length)], relPath);
}

/**
 * Every mirror URL for a full-size image, in rotation order.
 * Used by `MirrorImage` to fall through on a failed load without a round trip.
 */
export function getImageMirrorUrls(
  relPath: string,
  galleryId: number,
  cdn: NhCdnConfig = DEFAULT_CDN_CONFIG
): string[] {
  const servers = cdn.image_servers.length > 0 ? cdn.image_servers : DEFAULT_CDN_CONFIG.image_servers;
  return servers.map((_, i) => resolveImageUrl(relPath, galleryId, cdn, i));
}

/** Every mirror URL for a thumbnail, in rotation order. */
export function getThumbMirrorUrls(
  relPath: string,
  galleryId: number,
  cdn: NhCdnConfig = DEFAULT_CDN_CONFIG
): string[] {
  const servers = cdn.thumb_servers.length > 0 ? cdn.thumb_servers : DEFAULT_CDN_CONFIG.thumb_servers;
  return servers.map((_, i) => resolveThumbUrl(relPath, galleryId, cdn, i));
}

/** Attach a resolved thumbnail URL to a catalog entry. */
export function enrichSummaryUrls(
  summary: NhGallerySummary,
  cdn: NhCdnConfig = DEFAULT_CDN_CONFIG
): NhGallerySummary {
  return {
    ...summary,
    thumbnailUrl: resolveThumbUrl(summary.thumbnail, summary.id, cdn, 0),
  };
}

/** Attach resolved URLs to a gallery's cover, thumbnail and every page. */
export function enrichDetailUrls(
  detail: NhGalleryDetail,
  cdn: NhCdnConfig = DEFAULT_CDN_CONFIG
): NhGalleryDetail {
  return {
    ...detail,
    coverUrl: resolveThumbUrl(detail.cover.path, detail.id, cdn, 0),
    thumbnailUrl: resolveThumbUrl(detail.thumbnail.path, detail.id, cdn, 0),
    pages: (detail.pages ?? []).map((page) => ({
      ...page,
      imageUrl: resolveImageUrl(page.path, detail.id, cdn, 0),
      thumbUrl: resolveThumbUrl(page.thumbnail, detail.id, cdn, 0),
    })),
  };
}

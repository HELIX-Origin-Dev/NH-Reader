import type { DesktopBridge } from '@shared/ipc';
import { getGalleryHideReason } from '@shared/filterEngine';
import type { FilterSettings, NhGalleryDetail, NhGallerySummary } from '@shared/types';

/**
 * Filter-respecting random pick. nhentai's random endpoint ignores the
 * account blacklist entirely — one of the site's own rough edges this
 * app improves on: keep drawing (bounded) until a gallery passes the
 * same hard-filter rules as every grid, or give up and return null.
 * Calls happen only on an explicit Random press, never in background.
 */
export async function pickRandomGallery(
  desktop: Pick<DesktopBridge, 'api'>,
  filters: FilterSettings,
  accountBlacklistIds: number[],
  maxAttempts = 10
): Promise<NhGalleryDetail | null> {
  const attempts = Math.max(1, maxAttempts);
  for (let attempt = 0; attempt < attempts; attempt++) {
    const gallery = await desktop.api.getRandom();
    if (!getGalleryHideReason(asSummary(gallery), filters, accountBlacklistIds)) {
      return gallery;
    }
  }
  return null;
}

/** Minimal summary view of a detail for the hide-reason check. */
function asSummary(gallery: NhGalleryDetail): NhGallerySummary {
  return {
    id: gallery.id,
    media_id: gallery.media_id,
    english_title: gallery.title.english,
    japanese_title: gallery.title.japanese,
    thumbnail: gallery.thumbnail.path,
    thumbnail_width: gallery.thumbnail.width,
    thumbnail_height: gallery.thumbnail.height,
    num_pages: gallery.num_pages,
    num_favorites: gallery.num_favorites,
    tag_ids: (gallery.tags ?? []).map((tag) => tag.id),
  };
}

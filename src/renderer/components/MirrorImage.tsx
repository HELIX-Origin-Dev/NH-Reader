import { forwardRef, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { getImageMirrorUrls, getThumbMirrorUrls } from '@shared/cdn';

/**
 * Image with CDN mirror failover.
 *
 * A gallery's cover/page is served from a pool of mirrors; any single mirror
 * can be down, slow, or blocked for a session, which previously surfaced as
 * a broken-image glyph with no recovery. This component walks the pool
 * (`@shared/cdn`) in deterministic rotation order — the same order the
 * enrichment used for the first URL, so the happy path is unchanged — and
 * advances to the next mirror on `error`.
 *
 * Input may be a relative path (`/media/...`), an already-resolved absolute
 * CDN URL (the pathname is re-resolved against the pool), or a direct URL
 * (`nh-local:`, `data:`, `blob:`, non-CDN http) which is used as-is.
 */
export interface MirrorImageProps {
  /** Resolved URL (absolute or relative). */
  src?: string;
  /** Relative media path, preferred over `src` when both are given. */
  relPath?: string;
  galleryId?: number;
  kind?: 'thumb' | 'image';
  alt?: string;
  className?: string;
  style?: CSSProperties;
  loading?: 'lazy' | 'eager';
  draggable?: boolean;
  onLoad?: () => void;
}

const DIRECT = /^(?:nh-local:|data:|blob:)/i;
const HTTP = /^https?:\/\//i;

/** 1×1 transparent GIF swapped in after the last mirror fails (or no mirror
 *  exists) so surfaces never render the broken-image glyph — container
 *  backgrounds carry the visual instead. */
const TRANSPARENT_PIXEL =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';

function mirrorUrls(
  src: string | undefined,
  relPath: string | undefined,
  galleryId: number,
  kind: 'thumb' | 'image'
): string[] {
  // An empty relPath (local/collection summaries carry only a resolved
  // thumbnailUrl) must fall back to src, not blank the image.
  const input = relPath ? relPath : src ?? '';
  if (!input) return [];
  const pick = (path: string) =>
    kind === 'image' ? getImageMirrorUrls(path, galleryId) : getThumbMirrorUrls(path, galleryId);

  if (DIRECT.test(input)) return [input];
  if (HTTP.test(input)) {
    try {
      const url = new URL(input);
      // nhentai CDN hosts serve the same media path from every mirror in
      // their pool — but the pools differ: i*.nhentai.net serves full-size
      // pages, t*.nhentai.net serves covers/thumbs. A saved full-size URL
      // (e.g. a history thumbnail) re-resolved against the thumb pool
      // 404s everywhere, so the pool follows the *source host*, not the
      // caller's kind hint.
      if (/(?:^|\.)nhentai\.net$/i.test(url.hostname)) {
        const firstLabel = url.hostname.split('.')[0] ?? '';
        if (/^i\d+$/i.test(firstLabel)) return getImageMirrorUrls(url.pathname, galleryId);
        if (/^t\d+$/i.test(firstLabel)) return getThumbMirrorUrls(url.pathname, galleryId);
        return pick(url.pathname);
      }
      return [input];
    } catch {
      return [input];
    }
  }
  return pick(input);
}

export const MirrorImage = forwardRef<HTMLImageElement, MirrorImageProps>(function MirrorImage(
  { src, relPath, galleryId = 0, kind = 'thumb', alt = '', className, style, loading, draggable, onLoad },
  ref
) {
  const [attempt, setAttempt] = useState(0);
  const [exhausted, setExhausted] = useState(false);

  useEffect(() => {
    setAttempt(0);
    setExhausted(false);
  }, [src, relPath, galleryId, kind]);

  const mirrors = useMemo(
    () => mirrorUrls(src, relPath, galleryId, kind),
    [src, relPath, galleryId, kind]
  );

  const current = mirrors[Math.min(attempt, Math.max(0, mirrors.length - 1))] ?? '';
  const displaySrc = exhausted || !current ? TRANSPARENT_PIXEL : current;

  return (
    <img
      ref={ref}
      src={displaySrc}
      alt={alt}
      className={className}
      style={style}
      loading={loading}
      draggable={draggable}
      onLoad={onLoad}
      onError={() => {
        if (attempt < mirrors.length - 1) setAttempt((a) => a + 1);
        else setExhausted(true);
      }}
    />
  );
});

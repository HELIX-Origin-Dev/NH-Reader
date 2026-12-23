import { useEffect, useState } from 'react';
import { MirrorImage, type MirrorImageProps } from './MirrorImage';

/**
 * Downloaded-gallery cover from disk. The Electron build served these
 * over a custom `nh-local://` protocol; on Tauri the bridge mints a
 * blob URL instead (`downloads.coverUrl`). Missing/unreadable covers
 * render empty (MirrorImage's transparent pixel) — never a broken box.
 */
export function CoverImage({
  coverPath,
  galleryId,
  ...rest
}: { coverPath?: string; galleryId?: number } & Omit<MirrorImageProps, 'src' | 'relPath'>) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let cancelled = false;
    setSrc('');
    if (!coverPath) return;
    void window.desktop?.downloads
      .coverUrl(coverPath)
      .then((url) => {
        if (!cancelled) setSrc(url);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [coverPath]);
  return <MirrorImage src={src} galleryId={galleryId} kind="thumb" {...rest} />;
}

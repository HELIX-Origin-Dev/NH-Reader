import { Heart } from 'lucide-react';
import type { NhGallerySummary } from '@shared/types';
import { galleryLangBadge } from '../app/galleryMeta';
import { MirrorImage } from './MirrorImage';
import styles from './gallerycard.module.scss';

/**
 * Catalog gallery card — cover, language/page badges, read progress,
 * title and favourite count. Shared by Browse and Discover grids.
 *
 * Cover loads through MirrorImage (CDN mirror failover) and honours the
 * SFW blur setting until hovered.
 */
interface GalleryCardProps {
  gallery: NhGallerySummary;
  blur?: boolean;
  /** 0–100 read progress for this gallery, when known. */
  progressPct?: number;
  onOpen: (galleryId: number) => void;
}

export function GalleryCard({ gallery, blur = false, progressPct = 0, onOpen }: GalleryCardProps) {
  const title = gallery.english_title || gallery.japanese_title || `#${gallery.id}`;
  const badge = galleryLangBadge(gallery.tag_ids);
  const langClass = badge ? styles[`lang${badge.tone}`] : '';

  const pct = Math.min(100, Math.max(0, Math.round(progressPct)));

  return (
    <article
      className={styles.card}
      role="button"
      tabIndex={0}
      onClick={() => onOpen(gallery.id)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen(gallery.id);
        }
      }}
    >
      <div className={styles.coverWrap}>
        <MirrorImage
          className={blur ? styles.coverBlur : styles.cover}
          src={gallery.thumbnailUrl}
          relPath={gallery.thumbnail}
          galleryId={gallery.id}
          kind="thumb"
          alt=""
          loading="lazy"
        />
        <div className={styles.topBadges}>
          {badge ? <span className={`${styles.langBadge} ${langClass}`}>{badge.label}</span> : <span />}
          <span className={styles.pageBadge}>{gallery.num_pages}p</span>
        </div>
        {pct > 0 ? (
          <div className={styles.progressTrack}>
            <div className={styles.progressFill} style={{ width: `${pct}%` }} />
          </div>
        ) : null}
      </div>
      <div className={styles.body}>
        <div className={styles.title} title={title}>
          {title}
        </div>
        <div className={styles.metaRow}>
          <span>#{gallery.id}</span>
          <span><Heart size={12} aria-hidden="true" /> {gallery.num_favorites.toLocaleString()}</span>
        </div>
      </div>
    </article>
  );
}

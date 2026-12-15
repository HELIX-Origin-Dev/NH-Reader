import { NH_LANGUAGE_TAG_IDS } from '@shared/filterEngine';

/** Language badge shown on catalog cards: label + style-key suffix. */
export interface GalleryLangBadge {
  label: 'EN' | 'ZH' | 'JP';
  /** Matches the card stylesheet's language classes ('' style key). */
  tone: 'En' | 'Zh' | 'Jp';
}

/**
 * Language badge for a gallery's tag ids. Precedence EN > ZH > JP (first
 * match wins); galleries without a language tag get no badge.
 */
export function galleryLangBadge(tagIds: readonly number[] | undefined | null): GalleryLangBadge | null {
  if (!tagIds || tagIds.length === 0) return null;
  if (tagIds.includes(NH_LANGUAGE_TAG_IDS.english)) return { label: 'EN', tone: 'En' };
  if (tagIds.includes(NH_LANGUAGE_TAG_IDS.chinese)) return { label: 'ZH', tone: 'Zh' };
  if (tagIds.includes(NH_LANGUAGE_TAG_IDS.japanese)) return { label: 'JP', tone: 'Jp' };
  return null;
}

/**
 * Compact count for tag listings (`814`, `1.2k`, `10.8k`) — the format
 * the source site's tag pages use. Negative/NaN render as `0`.
 */
export function formatCompactCount(count: number | undefined | null): string {
  if (count === undefined || count === null || !Number.isFinite(count) || count < 0) return '0';
  if (count < 1000) return String(Math.round(count));
  const scaled = count / 1000;
  return `${scaled >= 100 ? Math.round(scaled) : scaled.toFixed(1).replace(/\.0$/, '')}k`;
}

/** Read-progress percentage (0–100) for a gallery, clamped. */
export function readProgressPct(lastPage: number, numPages: number): number {
  if (numPages <= 0 || lastPage <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((lastPage / numPages) * 100)));
}

import { describe, expect, it } from 'vitest';
import { NH_LANGUAGE_TAG_IDS } from '../../../src/shared/filterEngine';
import {
  formatCompactCount,
  galleryLangBadge,
  readProgressPct,
} from '../../../src/renderer/app/galleryMeta';

const EN = NH_LANGUAGE_TAG_IDS.english;
const ZH = NH_LANGUAGE_TAG_IDS.chinese;
const JP = NH_LANGUAGE_TAG_IDS.japanese;

describe('galleryLangBadge', () => {
  it('returns null for missing/empty/unrelated tag lists', () => {
    expect(galleryLangBadge(undefined)).toBeNull();
    expect(galleryLangBadge(null)).toBeNull();
    expect(galleryLangBadge([])).toBeNull();
    expect(galleryLangBadge([1, 2, 3])).toBeNull();
  });

  it('badges each language by its official tag id', () => {
    expect(galleryLangBadge([EN])).toEqual({ label: 'EN', tone: 'En' });
    expect(galleryLangBadge([ZH])).toEqual({ label: 'ZH', tone: 'Zh' });
    expect(galleryLangBadge([JP])).toEqual({ label: 'JP', tone: 'Jp' });
  });

  it('precedence is EN > ZH > JP regardless of order', () => {
    expect(galleryLangBadge([JP, ZH, EN])?.label).toBe('EN');
    expect(galleryLangBadge([JP, ZH])?.label).toBe('ZH');
    expect(galleryLangBadge([42, JP, 7])?.label).toBe('JP');
  });
});

describe('formatCompactCount', () => {
  it('formats small counts verbatim and large ones compact', () => {
    expect(formatCompactCount(0)).toBe('0');
    expect(formatCompactCount(814)).toBe('814');
    expect(formatCompactCount(999)).toBe('999');
    expect(formatCompactCount(1000)).toBe('1k');
    expect(formatCompactCount(1200)).toBe('1.2k');
    expect(formatCompactCount(10800)).toBe('10.8k');
    expect(formatCompactCount(123456)).toBe('123k');
  });

  it('guards missing/degenerate values', () => {
    expect(formatCompactCount(undefined)).toBe('0');
    expect(formatCompactCount(null)).toBe('0');
    expect(formatCompactCount(-3)).toBe('0');
    expect(formatCompactCount(Number.NaN)).toBe('0');
  });
});

describe('readProgressPct', () => {
  it('computes a rounded percentage', () => {
    expect(readProgressPct(1, 10)).toBe(10);
    expect(readProgressPct(3, 10)).toBe(30);
    expect(readProgressPct(10, 10)).toBe(100);
    expect(readProgressPct(1, 3)).toBe(33);
  });

  it('guards degenerate inputs and clamps overflow', () => {
    expect(readProgressPct(0, 10)).toBe(0);
    expect(readProgressPct(5, 0)).toBe(0);
    expect(readProgressPct(-1, 10)).toBe(0);
    expect(readProgressPct(15, 10)).toBe(100);
  });
});

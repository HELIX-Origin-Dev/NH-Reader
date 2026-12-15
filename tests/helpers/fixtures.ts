/**
 * Shared test fixtures and builders.
 *
 * Every suite should construct domain objects through these builders rather
 * than hand-writing object literals. That keeps tests short, makes a change to
 * the domain shape a single edit here instead of fifty edits across suites, and
 * makes each test state only the fields it actually cares about.
 *
 * Convention: builders take a partial override and return a complete, valid
 * object, so a test reads as "a gallery whose id is 7" rather than a wall of
 * unrelated fields.
 */
import type {
  FilterSettings,
  NhCdnConfig,
  NhGalleryDetail,
  NhGalleryPage,
  NhGallerySummary,
  NhTag,
  NhTagRef,
} from '@shared/types';
import { DEFAULT_FILTER_SETTINGS } from '@shared/filterEngine';
import { DEFAULT_CDN_CONFIG } from '@shared/cdn';

// ── CDN ───────────────────────────────────────────────────────────────────

/** A CDN config with a known number of mirrors, for rotation assertions. */
export function makeCdnConfig(overrides: Partial<NhCdnConfig> = {}): NhCdnConfig {
  return {
    image_servers: overrides.image_servers ?? ['https://img-a.test', 'https://img-b.test', 'https://img-c.test'],
    thumb_servers: overrides.thumb_servers ?? ['https://thumb-a.test', 'https://thumb-b.test'],
  };
}

export { DEFAULT_CDN_CONFIG };

// ── Tags ──────────────────────────────────────────────────────────────────

export function makeTag(overrides: Partial<NhTag> = {}): NhTag {
  return {
    id: 1,
    type: 'tag',
    name: 'sample',
    slug: 'sample',
    count: 42,
    ...overrides,
  };
}

export function makeTagRef(overrides: Partial<NhTagRef> = {}): NhTagRef {
  return {
    id: 1,
    type: 'tag',
    name: 'sample',
    ...overrides,
  };
}

// ── Galleries ─────────────────────────────────────────────────────────────

export function makeSummary(overrides: Partial<NhGallerySummary> = {}): NhGallerySummary {
  return {
    id: 1000,
    media_id: '1000',
    english_title: 'A sample gallery',
    japanese_title: null,
    thumbnail: '/thumbs/1000/thumb.jpg',
    thumbnail_width: 350,
    thumbnail_height: 500,
    num_pages: 24,
    num_favorites: 12,
    tag_ids: [],
    ...overrides,
  };
}

export function makePage(overrides: Partial<NhGalleryPage> = {}): NhGalleryPage {
  return {
    number: 1,
    path: '/galleries/1000/1.jpg',
    width: 1200,
    height: 1700,
    thumbnail: '/galleries/1000/1t.jpg',
    thumbnail_width: 300,
    thumbnail_height: 425,
    ...overrides,
  };
}

export function makeDetail(overrides: Partial<NhGalleryDetail> = {}): NhGalleryDetail {
  return {
    id: 1000,
    media_id: '1000',
    title: {
      english: 'A sample gallery',
      japanese: null,
      pretty: 'A Sample Gallery',
    },
    cover: { path: '/covers/1000/cover.jpg', width: 350, height: 500 },
    thumbnail: { path: '/thumbs/1000/thumb.jpg', width: 350, height: 500 },
    scanlator: '',
    upload_date: 1_700_000_000,
    tags: [makeTag()],
    num_pages: 24,
    num_favorites: 12,
    pages: [makePage({ number: 1 }), makePage({ number: 2, path: '/galleries/1000/2.jpg' })],
    ...overrides,
  };
}

// ── Filters ───────────────────────────────────────────────────────────────

/**
 * Filter settings, defaulting to *no filtering* unless a rule is specified.
 *
 * `DEFAULT_FILTER_SETTINGS` has `hardHideBlacklisted: true`, which is the
 * production default; tests usually want the opposite so they only assert the
 * one rule under test. Pass `{ hardHideBlacklisted: true }` to opt in.
 */
export function makeFilters(overrides: Partial<FilterSettings> = {}): FilterSettings {
  return {
    ...DEFAULT_FILTER_SETTINGS,
    hardHideBlacklisted: false,
    syncWithAccountBlacklist: false,
    excludedTags: [],
    requiredTags: [],
    requiredLanguage: 'all',
    excludedLanguages: [],
    minPages: 0,
    maxPages: 0,
    mutedKeywords: [],
    ...overrides,
  };
}

// ── Composite helpers ─────────────────────────────────────────────────────

/** A gallery carrying specific tag ids — the common filtering case. */
export function makeSummaryWithTags(tagIds: number[], overrides: Partial<NhGallerySummary> = {}) {
  return makeSummary({ tag_ids: tagIds, ...overrides });
}

/** A gallery with a given page count, for page-bound rules. */
export function makeSummaryWithPages(numPages: number, overrides: Partial<NhGallerySummary> = {}) {
  return makeSummary({ num_pages: numPages, ...overrides });
}

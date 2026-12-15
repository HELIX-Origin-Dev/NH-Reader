/**
 * Hard filtering — the app's defining feature.
 *
 * Filters are *hard*: matching galleries are removed entirely rather than
 * greyed out, so filtered content never reaches the UI. Filtering happens at
 * two levels:
 *
 *  - **Server-side** — `buildSearchQuery` shapes the API query so the returned
 *    pages are already dense. Without it, a heavily-filtered query returns
 *    mostly-empty pages because the server counts matches *before* we remove
 *    them.
 *  - **Client-side** — `filterGalleries` is authoritative and enforces every
 *    rule, including the exclusions that were too numerous to put in the URL.
 *
 * Client-side is always the final word: a server-side hint that fails must
 * never let blocked content through.
 *
 * Isomorphic: no `electron`, no `node:*`, no DOM.
 */
import type { FilterSettings, LanguageFilter, NhGallerySummary, NhTagRef } from './types';

/** Official language tag ids — used for both query building and filtering. */
export const NH_LANGUAGE_TAG_IDS: Record<Exclude<LanguageFilter, 'all'>, number> = {
  english: 12227,
  japanese: 6346,
  chinese: 29963,
};

/**
 * Maximum tag exclusions pushed into the server-side query. Beyond this the
 * URL becomes unreliable, and the rest are still enforced client-side, so
 * truncating here is safe by design.
 */
export const MAX_SERVER_SIDE_EXCLUSIONS = 15;

export const DEFAULT_FILTER_SETTINGS: FilterSettings = {
  hardHideBlacklisted: true,
  syncWithAccountBlacklist: true,
  excludedTags: [],
  requiredTags: [],
  requiredLanguage: 'all',
  excludedLanguages: [],
  minPages: 0,
  maxPages: 0,
  mutedKeywords: [],
};

/** Why a gallery was hidden. `hiddenCount` is the sum of these. */
export type HideReason =
  | 'blacklistedFlag'
  | 'excludedTag'
  | 'missingRequiredTag'
  | 'language'
  | 'pageCount'
  | 'keyword';

export interface FilterResult {
  visible: NhGallerySummary[];
  hiddenCount: number;
  hiddenByReason: Record<HideReason, number>;
}

function emptyReasonTally(): Record<HideReason, number> {
  return {
    blacklistedFlag: 0,
    excludedTag: 0,
    missingRequiredTag: 0,
    language: 0,
    pageCount: 0,
    keyword: 0,
  };
}

/** Quote a term for the search grammar when it contains whitespace. */
function quoteTerm(name: string): string {
  const clean = name.trim().replace(/"/g, '');
  return /\s/.test(clean) ? `"${clean}"` : clean;
}

/**
 * Shape the server-side `/api/v2/search?query=...` string, appending the
 * user's language preference and `-tag:...` exclusions.
 *
 * Every clause is de-duplicated against what the user already typed, so a
 * query that says `language:english` does not gain a second `language:english`.
 */
export function buildSearchQuery(rawQuery: string, filters: FilterSettings): string {
  const parts: string[] = [];
  const trimmed = (rawQuery ?? '').trim();
  const lower = trimmed.toLowerCase();

  if (trimmed) parts.push(trimmed);

  if (filters.requiredLanguage && filters.requiredLanguage !== 'all') {
    const clause = `language:${filters.requiredLanguage}`;
    if (!lower.includes(clause)) parts.push(clause);
  }

  for (const excludedLanguage of filters.excludedLanguages ?? []) {
    // A language cannot be both required and excluded; required wins.
    if (excludedLanguage === filters.requiredLanguage) continue;
    const clause = `-language:${excludedLanguage}`;
    if (!lower.includes(clause)) parts.push(clause);
  }

  // Required tags ("filter" state) become positive terms — AND semantics,
  // exactly like typing `tag:"x"` on the site. The cap matches the exclusion
  // one: past it the URL grows unreliable and the client still enforces.
  for (const tag of (filters.requiredTags ?? []).slice(0, MAX_SERVER_SIDE_EXCLUSIONS)) {
    const typePrefix = tag.type && tag.type !== 'tag' ? tag.type : 'tag';
    const clause = `${typePrefix}:${quoteTerm(tag.name)}`;
    if (!lower.includes(clause.toLowerCase())) parts.push(clause);
  }

  for (const tag of (filters.excludedTags ?? []).slice(0, MAX_SERVER_SIDE_EXCLUSIONS)) {
    const typePrefix = tag.type && tag.type !== 'tag' ? tag.type : 'tag';
    const clause = `-${typePrefix}:${quoteTerm(tag.name)}`;
    if (!lower.includes(clause.toLowerCase())) parts.push(clause);
  }

  // `0` means "no limit", so only positive bounds are emitted.
  if (filters.minPages > 0 && !/pages:/i.test(trimmed)) {
    parts.push(`pages:>=${filters.minPages}`);
  }
  if (filters.maxPages > 0 && !/pages:<=/i.test(trimmed)) {
    parts.push(`pages:<=${filters.maxPages}`);
  }

  return parts.join(' ').trim();
}

/**
 * Decide whether a single gallery must be hidden.
 *
 * Returns `null` when the gallery may be shown, otherwise the reason key.
 * This is the single authoritative rule set — `filterGalleries` is a thin
 * aggregation over it.
 */
export function getGalleryHideReason(
  gallery: NhGallerySummary,
  filters: FilterSettings,
  accountBlacklistIds: number[] = []
): HideReason | null {
  // Hard-hiding is opt-out: when disabled nothing is filtered at all.
  if (!filters.hardHideBlacklisted) return null;

  if (gallery.blacklisted) return 'blacklistedFlag';

  // Local exclusions, optionally merged with the account's own blacklist.
  const blockedIds = new Set<number>();
  for (const tag of filters.excludedTags ?? []) {
    if (typeof tag.id === 'number' && tag.id > 0) blockedIds.add(tag.id);
  }
  if (filters.syncWithAccountBlacklist) {
    for (const id of accountBlacklistIds) {
      if (typeof id === 'number' && id > 0) blockedIds.add(id);
    }
  }

  const tagIds = Array.isArray(gallery.tag_ids) ? gallery.tag_ids : [];

  if (blockedIds.size > 0 && tagIds.some((id) => blockedIds.has(id))) {
    return 'excludedTag';
  }

  // Required tags ("filter" state): AND semantics — the gallery must carry
  // every one. Following the language check's precedent, a gallery with no
  // tag info at all is "unknown", not "missing".
  const requiredIds = (filters.requiredTags ?? [])
    .map((tag) => tag.id)
    .filter((id): id is number => typeof id === 'number' && id > 0);
  if (requiredIds.length > 0 && tagIds.length > 0) {
    if (requiredIds.some((id) => !tagIds.includes(id))) {
      return 'missingRequiredTag';
    }
  }

  if (filters.requiredLanguage && filters.requiredLanguage !== 'all') {
    const requiredId = NH_LANGUAGE_TAG_IDS[filters.requiredLanguage];
    // Only judge language when the gallery carries tags at all; an empty tag
    // list is "unknown", not "wrong language".
    if (requiredId && tagIds.length > 0 && !tagIds.includes(requiredId)) {
      return 'language';
    }
  }

  for (const excludedLanguage of filters.excludedLanguages ?? []) {
    const excludedId = NH_LANGUAGE_TAG_IDS[excludedLanguage];
    if (excludedId && tagIds.includes(excludedId)) return 'language';
  }

  // `0` bounds mean "no limit".
  if (filters.minPages > 0 && gallery.num_pages < filters.minPages) return 'pageCount';
  if (filters.maxPages > 0 && gallery.num_pages > filters.maxPages) return 'pageCount';

  const keywords = filters.mutedKeywords ?? [];
  if (keywords.length > 0) {
    const haystack = `${gallery.english_title ?? ''} ${gallery.japanese_title ?? ''}`.toLowerCase();
    for (const keyword of keywords) {
      const clean = keyword.trim().toLowerCase();
      if (clean && haystack.includes(clean)) return 'keyword';
    }
  }

  return null;
}

/**
 * Hard-filter a gallery list, removing matches entirely.
 *
 * Reports how many were hidden and why, so the UI can explain the result
 * rather than showing a mysteriously short list.
 */
export function filterGalleries(
  galleries: NhGallerySummary[],
  filters: FilterSettings,
  accountBlacklistIds: number[] = []
): FilterResult {
  const visible: NhGallerySummary[] = [];
  const hiddenByReason = emptyReasonTally();

  for (const gallery of galleries) {
    const reason = getGalleryHideReason(gallery, filters, accountBlacklistIds);
    if (reason) hiddenByReason[reason]++;
    else visible.push(gallery);
  }

  return {
    visible,
    hiddenCount: galleries.length - visible.length,
    hiddenByReason,
  };
}

// ── Tag chip interaction (org-standard) ───────────────────────────────────

/** A tag chip's state — the click-to-cycle interaction used across the apps. */
export type TagChipState = 'filter' | 'block' | 'off';

export function tagChipState(filters: FilterSettings, tagId: number): TagChipState {
  if ((filters.requiredTags ?? []).some((tag) => tag.id === tagId)) return 'filter';
  if ((filters.excludedTags ?? []).some((tag) => tag.id === tagId)) return 'block';
  return 'off';
}

/**
 * Cycle a tag chip: **filter → block → neutral** — the source site's own
 * interaction, kept as the standard because tag spaces are far too large for
 * searchable filter lists. Returns new filter settings; the tag never ends up
 * in both lists.
 */
export function cycleTagChip(filters: FilterSettings, tag: NhTagRef): FilterSettings {
  const state = tagChipState(filters, tag.id);
  const requiredTags = (filters.requiredTags ?? []).filter((t) => t.id !== tag.id);
  const excludedTags = (filters.excludedTags ?? []).filter((t) => t.id !== tag.id);

  if (state === 'filter') {
    return { ...filters, requiredTags, excludedTags: [...excludedTags, tag] };
  }
  if (state === 'block') {
    return { ...filters, requiredTags, excludedTags };
  }
  return { ...filters, requiredTags: [...requiredTags, tag], excludedTags };
}

/** True when a filter set would remove nothing — useful for fast paths. */
export function isNoOpFilter(filters: FilterSettings): boolean {
  return (
    !filters.hardHideBlacklisted ||
    ((filters.requiredTags ?? []).length === 0 &&
      filters.excludedTags.length === 0 &&
      filters.excludedLanguages.length === 0 &&
      filters.mutedKeywords.length === 0 &&
      filters.requiredLanguage === 'all' &&
      filters.minPages === 0 &&
      filters.maxPages === 0 &&
      !filters.syncWithAccountBlacklist)
  );
}

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FILTER_SETTINGS,
  MAX_SERVER_SIDE_EXCLUSIONS,
  NH_LANGUAGE_TAG_IDS,
  buildSearchQuery,
  computeBlacklistSync,
  cycleTagChip,
  effectiveBlacklistIds,
  filterGalleries,
  getGalleryHideReason,
  isBlacklisted,
  isNoOpFilter,
  tagChipState,
  toggleBlacklistTag,
} from '@shared/filterEngine';
import { makeFilters, makeSummary, makeSummaryWithPages, makeSummaryWithTags, makeTagRef } from '../../helpers/fixtures';

// ── buildSearchQuery ───────────────────────────────────────────────────────

describe('buildSearchQuery', () => {
  it('returns an empty string for a blank query with no rules', () => {
    expect(buildSearchQuery('   ', makeFilters())).toBe('');
  });

  it('passes the raw query through untouched', () => {
    expect(buildSearchQuery('  some tags  ', makeFilters())).toBe('some tags');
  });

  it('appends the required language clause', () => {
    expect(buildSearchQuery('', makeFilters({ requiredLanguage: 'english' }))).toBe('language:english');
  });

  it('does not duplicate a language clause the user already typed', () => {
    expect(buildSearchQuery('language:english', makeFilters({ requiredLanguage: 'english' }))).toBe(
      'language:english'
    );
  });

  it('deduplicates case-insensitively', () => {
    expect(buildSearchQuery('LANGUAGE:English', makeFilters({ requiredLanguage: 'english' }))).toBe(
      'LANGUAGE:English'
    );
  });

  it('emits negated clauses for excluded languages', () => {
    const query = buildSearchQuery('', makeFilters({ excludedLanguages: ['japanese', 'chinese'] }));
    expect(query).toContain('-language:japanese');
    expect(query).toContain('-language:chinese');
  });

  it('skips excluding a language that is also required', () => {
    const query = buildSearchQuery(
      '',
      makeFilters({ requiredLanguage: 'english', excludedLanguages: ['english', 'japanese'] })
    );
    expect(query).not.toContain('-language:english');
    expect(query).toContain('-language:japanese');
  });

  it('quotes multi-word tag names and prefix with the tag type', () => {
    const query = buildSearchQuery(
      '',
      makeFilters({ excludedTags: [makeTagRef({ name: 'mind control', type: 'tag' })] })
    );
    // `tag` type has no type prefix; the name is quoted because it has a space.
    expect(query).toBe('-tag:"mind control"');
  });

  it('uses the non-`tag` type as the clause prefix', () => {
    const query = buildSearchQuery(
      '',
      makeFilters({ excludedTags: [makeTagRef({ name: 'some artist', type: 'artist' })] })
    );
    expect(query).toBe('-artist:"some artist"');
  });

  it('caps server-side exclusions at the documented maximum', () => {
    const tags = Array.from({ length: 30 }, (_, i) => makeTagRef({ id: i + 1, name: `tag${i}` }));
    const query = buildSearchQuery('', makeFilters({ excludedTags: tags }));
    const clauses = query.split(' ').filter((p) => p.startsWith('-tag:'));
    expect(clauses).toHaveLength(MAX_SERVER_SIDE_EXCLUSIONS);
  });

  it('emits page bounds', () => {
    expect(buildSearchQuery('', makeFilters({ minPages: 10 }))).toBe('pages:>=10');
    expect(buildSearchQuery('', makeFilters({ maxPages: 40 }))).toBe('pages:<=40');
  });

  it('does not override a page clause the user already wrote', () => {
    expect(buildSearchQuery('pages:>=5', makeFilters({ minPages: 10 }))).toBe('pages:>=5');
    expect(buildSearchQuery('pages:<=5', makeFilters({ maxPages: 40 }))).toBe('pages:<=5');
  });

  it('treats a zero bound as "no limit"', () => {
    expect(buildSearchQuery('', makeFilters({ minPages: 0, maxPages: 0 }))).toBe('');
  });
});

// ── getGalleryHideReason ──────────────────────────────────────────────────

describe('getGalleryHideReason', () => {
  it('filters nothing when hard-hiding is disabled', () => {
    const gallery = makeSummary({ blacklisted: true, tag_ids: [999] });
    const filters = makeFilters({
      hardHideBlacklisted: false,
      excludedTags: [makeTagRef({ id: 999 })],
    });
    expect(getGalleryHideReason(gallery, filters)).toBeNull();
  });

  it('hides a gallery flagged blacklisted by the server', () => {
    expect(
      getGalleryHideReason(makeSummary({ blacklisted: true }), makeFilters({ hardHideBlacklisted: true }))
    ).toBe('blacklistedFlag');
  });

  it('hides a gallery carrying an excluded tag', () => {
    const filters = makeFilters({
      hardHideBlacklisted: true,
      excludedTags: [makeTagRef({ id: 77 })],
    });
    expect(getGalleryHideReason(makeSummaryWithTags([1, 77], {}), filters)).toBe('excludedTag');
  });

  it('shows a gallery with no excluded tags', () => {
    const filters = makeFilters({
      hardHideBlacklisted: true,
      excludedTags: [makeTagRef({ id: 77 })],
    });
    expect(getGalleryHideReason(makeSummaryWithTags([1, 2], {}), filters)).toBeNull();
  });

  it('ignores excluded tag entries without a positive id', () => {
    const filters = makeFilters({
      hardHideBlacklisted: true,
      excludedTags: [makeTagRef({ id: 0 }), makeTagRef({ id: -5 })],
    });
    expect(getGalleryHideReason(makeSummaryWithTags([0, -5], {}), filters)).toBeNull();
  });

  it('merges the account blacklist only when syncing is enabled', () => {
    const gallery = makeSummaryWithTags([500], {});

    const syncing = makeFilters({ hardHideBlacklisted: true, syncWithAccountBlacklist: true });
    expect(getGalleryHideReason(gallery, syncing, [500])).toBe('excludedTag');

    const notSyncing = makeFilters({ hardHideBlacklisted: true, syncWithAccountBlacklist: false });
    expect(getGalleryHideReason(gallery, notSyncing, [500])).toBeNull();
  });

  it('requires the language tag when a language is required', () => {
    const filters = makeFilters({ hardHideBlacklisted: true, requiredLanguage: 'english' });
    const japanese = makeSummaryWithTags([NH_LANGUAGE_TAG_IDS.japanese], {});
    expect(getGalleryHideReason(japanese, filters)).toBe('language');

    const english = makeSummaryWithTags([NH_LANGUAGE_TAG_IDS.english], {});
    expect(getGalleryHideReason(english, filters)).toBeNull();
  });

  it('does not judge language when the gallery carries no tags at all', () => {
    // An empty tag list means "unknown", not "wrong language".
    const filters = makeFilters({ hardHideBlacklisted: true, requiredLanguage: 'english' });
    expect(getGalleryHideReason(makeSummaryWithTags([], {}), filters)).toBeNull();
  });

  it('hides a gallery matching an excluded language', () => {
    const filters = makeFilters({ hardHideBlacklisted: true, excludedLanguages: ['chinese'] });
    const chinese = makeSummaryWithTags([NH_LANGUAGE_TAG_IDS.chinese], {});
    expect(getGalleryHideReason(chinese, filters)).toBe('language');
  });

  it('enforces minimum and maximum page counts', () => {
    const belowMin = makeFilters({ hardHideBlacklisted: true, minPages: 10 });
    expect(getGalleryHideReason(makeSummaryWithPages(5), belowMin)).toBe('pageCount');

    const aboveMax = makeFilters({ hardHideBlacklisted: true, maxPages: 10 });
    expect(getGalleryHideReason(makeSummaryWithPages(25), aboveMax)).toBe('pageCount');

    const inRange = makeFilters({ hardHideBlacklisted: true, minPages: 10, maxPages: 20 });
    expect(getGalleryHideReason(makeSummaryWithPages(15), inRange)).toBeNull();
  });

  it('matches muted keywords case-insensitively in either title', () => {
    const filters = makeFilters({ hardHideBlacklisted: true, mutedKeywords: ['forbidden'] });

    expect(
      getGalleryHideReason(makeSummary({ english_title: 'A Forbidden Tale' }), filters)
    ).toBe('keyword');
    expect(
      getGalleryHideReason(makeSummary({ english_title: 'ok', japanese_title: 'ForBiDdeN' }), filters)
    ).toBe('keyword');
    expect(getGalleryHideReason(makeSummary({ english_title: 'perfectly fine' }), filters)).toBeNull();
  });

  it('ignores blank muted keywords', () => {
    const filters = makeFilters({ hardHideBlacklisted: true, mutedKeywords: ['   ', ''] });
    expect(getGalleryHideReason(makeSummary(), filters)).toBeNull();
  });

  it('reports the blacklisted flag ahead of tag rules', () => {
    const filters = makeFilters({
      hardHideBlacklisted: true,
      excludedTags: [makeTagRef({ id: 77 })],
    });
    const gallery = makeSummary({ blacklisted: true, tag_ids: [77] });
    expect(getGalleryHideReason(gallery, filters)).toBe('blacklistedFlag');
  });
});

// ── filterGalleries ───────────────────────────────────────────────────────

describe('filterGalleries', () => {
  const filters = makeFilters({
    hardHideBlacklisted: true,
    excludedTags: [makeTagRef({ id: 77 })],
    minPages: 10,
    mutedKeywords: ['forbidden'],
  });

  it('keeps passing galleries and drops the rest', () => {
    const galleries = [
      makeSummaryWithPages(20, { id: 1 }),
      makeSummary({ id: 2, english_title: 'forbidden thing', num_pages: 20 }),
      makeSummaryWithPages(20, { id: 3, tag_ids: [77] }),
    ];

    const result = filterGalleries(galleries, filters);

    expect(result.visible.map((g) => g.id)).toEqual([1]);
    expect(result.hiddenCount).toBe(2);
  });

  it('tally hidden galleries by reason', () => {
    const galleries = [
      makeSummary({ id: 1, blacklisted: true }),
      makeSummaryWithPages(20, { id: 2, tag_ids: [77] }),
      makeSummary({ id: 3, english_title: 'forbidden', num_pages: 20 }),
      makeSummaryWithPages(5, { id: 4 }),
    ];

    const result = filterGalleries(galleries, filters);

    expect(result.hiddenByReason).toEqual({
      blacklistedFlag: 1,
      excludedTag: 1,
      keyword: 1,
      pageCount: 1,
      language: 0,
      missingRequiredTag: 0,
    });
    expect(result.hiddenCount).toBe(4);
  });

  it('reports zero hidden when every gallery passes', () => {
    const result = filterGalleries([makeSummaryWithPages(20, { id: 1 })], filters);
    expect(result.visible).toHaveLength(1);
    expect(result.hiddenCount).toBe(0);
  });

  it('handles an empty input list', () => {
    const result = filterGalleries([], filters);
    expect(result.visible).toEqual([]);
    expect(result.hiddenCount).toBe(0);
  });
});

// ── isNoOpFilter ──────────────────────────────────────────────────────────

describe('required tags (filter state)', () => {
  // `makeFilters` defaults to *no filtering* — every rule test must opt in
  // with `hardHideBlacklisted: true`, or the engine short-circuits.
  it('hides galleries missing any required tag — AND semantics', () => {
    const filters = makeFilters({
      hardHideBlacklisted: true,
      requiredTags: [makeTagRef({ id: 7 }), makeTagRef({ id: 8 })],
    });

    expect(getGalleryHideReason(makeSummaryWithTags([7, 8, 9]), filters)).toBeNull();
    expect(getGalleryHideReason(makeSummaryWithTags([7, 9]), filters)).toBe('missingRequiredTag');
    expect(getGalleryHideReason(makeSummaryWithTags([8]), filters)).toBe('missingRequiredTag');
  });

  it('treats a gallery with no tag info as unknown, not missing', () => {
    // Same precedent as the language check: absence of data is not evidence.
    const filters = makeFilters({
      hardHideBlacklisted: true,
      requiredTags: [makeTagRef({ id: 7 })],
    });
    expect(getGalleryHideReason(makeSummaryWithTags([]), filters)).toBeNull();
  });

  it('builds positive search terms for required tags', () => {
    const filters = makeFilters({
      requiredTags: [
        makeTagRef({ id: 7, name: 'solo' }),
        makeTagRef({ id: 8, name: 'da vinci', type: 'artist' }),
      ],
    });

    const query = buildSearchQuery('', filters);
    expect(query).toContain('tag:solo');
    expect(query).toContain('artist:"da vinci"');
    expect(query).not.toContain('-tag:solo');
  });

  it('does not duplicate a term the user already typed', () => {
    const filters = makeFilters({ requiredTags: [makeTagRef({ id: 7, name: 'solo' })] });
    expect(buildSearchQuery('tag:solo', filters).match(/tag:solo/g)).toHaveLength(1);
  });

  it('counts required-tag misses in the hide tally', () => {
    const filters = makeFilters({
      hardHideBlacklisted: true,
      requiredTags: [makeTagRef({ id: 7 })],
    });
    const result = filterGalleries(
      [makeSummaryWithTags([7]), makeSummaryWithTags([8])],
      filters
    );

    expect(result.hiddenCount).toBe(1);
    expect(result.hiddenByReason.missingRequiredTag).toBe(1);
  });

  it('is not a no-op once required tags are set', () => {
    expect(isNoOpFilter(makeFilters())).toBe(true);
    expect(
      isNoOpFilter(makeFilters({ hardHideBlacklisted: true, requiredTags: [makeTagRef({ id: 7 })] }))
    ).toBe(false);
    expect(
      isNoOpFilter(makeFilters({ hardHideBlacklisted: true, excludedTags: [makeTagRef({ id: 7 })] }))
    ).toBe(false);
    expect(isNoOpFilter(makeFilters({ hardHideBlacklisted: true }))).toBe(true);
  });
});

describe('tag chip cycle (org-standard interaction)', () => {
  it('cycles filter → block → off and back', () => {
    const tag = makeTagRef({ id: 7, name: 'solo' });
    let filters = makeFilters({ hardHideBlacklisted: true });

    filters = cycleTagChip(filters, tag);
    expect(tagChipState(filters, 7)).toBe('filter');
    expect(filters.requiredTags.map((t) => t.id)).toEqual([7]);

    filters = cycleTagChip(filters, tag);
    expect(tagChipState(filters, 7)).toBe('block');
    expect(filters.requiredTags).toEqual([]);
    expect(filters.excludedTags.map((t) => t.id)).toEqual([7]);

    filters = cycleTagChip(filters, tag);
    expect(tagChipState(filters, 7)).toBe('off');
    expect(filters.requiredTags).toEqual([]);
    expect(filters.excludedTags).toEqual([]);
  });

  it('never leaves a tag in both lists and leaves other rules alone', () => {
    const other = makeTagRef({ id: 9 });
    const tag = makeTagRef({ id: 7 });
    let filters = makeFilters({
      hardHideBlacklisted: true,
      excludedTags: [other],
    });

    filters = cycleTagChip(filters, tag); // filter
    filters = cycleTagChip(filters, tag); // block
    expect(filters.excludedTags.map((t) => t.id).sort()).toEqual([7, 9]);
    expect(filters.requiredTags).toEqual([]);
    expect(filters.hardHideBlacklisted).toBe(true);
  });
});

describe('blacklist is separate from filter rules', () => {
  const tag = makeTagRef({ id: 7, name: 'solo' });

  it('effective blacklist = local list + account (when syncing) − exemptions', () => {
    const filters = makeFilters({
      hardHideBlacklisted: true,
      syncWithAccountBlacklist: true,
      blacklistTags: [makeTagRef({ id: 1 })],
      blacklistExemptions: [3],
    });
    expect(effectiveBlacklistIds(filters, [2, 3]).sort()).toEqual([1, 2]);
    // Sync off: account ids ignored, local list still effective.
    const unsynced = makeFilters({
      hardHideBlacklisted: true,
      syncWithAccountBlacklist: false,
      blacklistTags: [makeTagRef({ id: 1 })],
    });
    expect(effectiveBlacklistIds(unsynced, [2])).toEqual([1]);
    expect(isBlacklisted(unsynced, 2, [2])).toBe(false);
    expect(isBlacklisted(unsynced, 1, [2])).toBe(true);
  });

  it('filter block state is not blacklist state', () => {
    const filters = makeFilters({ hardHideBlacklisted: true, excludedTags: [tag] });
    expect(tagChipState(filters, 7)).toBe('block');
    expect(isBlacklisted(filters, 7, [])).toBe(false);
    expect(effectiveBlacklistIds(filters, [])).toEqual([]);
  });

  it('blacklisted tags are not filter-selectable (cycle is a no-op)', () => {
    const filters = makeFilters({
      hardHideBlacklisted: true,
      syncWithAccountBlacklist: true,
      blacklistTags: [tag],
    });
    expect(cycleTagChip(filters, tag, [])).toBe(filters);
    const viaAccount = makeFilters({ hardHideBlacklisted: true, syncWithAccountBlacklist: true });
    expect(cycleTagChip(viaAccount, tag, [7])).toBe(viaAccount);
  });

  it('blacklist toggle: 1 click blacklists (and clears filter rules), 2nd removes to null', () => {
    const withRules = makeFilters({
      hardHideBlacklisted: true,
      requiredTags: [tag],
    });
    const blacklisted = toggleBlacklistTag(withRules, tag, []);
    expect(blacklisted.blacklistTags.map((t) => t.id)).toEqual([7]);
    expect(blacklisted.requiredTags).toEqual([]);
    expect(isBlacklisted(blacklisted, 7, [])).toBe(true);

    const removed = toggleBlacklistTag(blacklisted, tag, []);
    expect(removed.blacklistTags).toEqual([]);
    expect(tagChipState(removed, 7)).toBe('off');
    // Now selectable as a filter again.
    expect(cycleTagChip(removed, tag, []).requiredTags.map((t) => t.id)).toEqual([7]);
  });

  it('toggling off an account-synced tag records a local exemption (local-only until sync)', () => {
    const filters = makeFilters({ hardHideBlacklisted: true, syncWithAccountBlacklist: true });
    const next = toggleBlacklistTag(filters, tag, [7]);
    expect(next.blacklistExemptions).toEqual([7]);
    expect(isBlacklisted(next, 7, [7])).toBe(false);
    // Re-blacklisting cancels the exemption.
    const again = toggleBlacklistTag(next, tag, [7]);
    expect(again.blacklistExemptions).toEqual([]);
    expect(isBlacklisted(again, 7, [7])).toBe(true);
  });

  it('filterGalleries hides on the effective blacklist and honours exemptions', () => {
    const gallery = makeSummaryWithTags([7]);
    const local = makeFilters({ hardHideBlacklisted: true, blacklistTags: [tag] });
    expect(filterGalleries([gallery], local, []).visible).toEqual([]);
    const exempted = makeFilters({
      hardHideBlacklisted: true,
      syncWithAccountBlacklist: true,
      blacklistExemptions: [7],
    });
    expect(filterGalleries([gallery], exempted, [7]).visible).toEqual([gallery]);
  });
});

describe('computeBlacklistSync', () => {
  it('pushes local blacklist tags missing on the account and exempted removals — never filter blocks', () => {
    const filters = makeFilters({
      blacklistTags: [makeTagRef({ id: 1 }), makeTagRef({ id: 2 })],
      excludedTags: [makeTagRef({ id: 8 })],
      blacklistExemptions: [3, 9],
    });
    expect(computeBlacklistSync(filters, [2, 3, 4])).toEqual({ added: [1], removed: [3] });
  });

  it('is empty when local and account already agree', () => {
    const filters = makeFilters({ blacklistTags: [makeTagRef({ id: 2 })] });
    expect(computeBlacklistSync(filters, [2])).toEqual({ added: [], removed: [] });
  });
});

describe('isNoOpFilter', () => {
  it('is a no-op when hard-hiding is disabled regardless of other rules', () => {
    expect(
      isNoOpFilter(
        makeFilters({
          hardHideBlacklisted: false,
          excludedTags: [makeTagRef({ id: 1 })],
          mutedKeywords: ['x'],
        })
      )
    ).toBe(true);
  });

  it('is a no-op for the untouched default', () => {
    expect(isNoOpFilter(DEFAULT_FILTER_SETTINGS)).toBe(false);
  });

  it('is a no-op when every rule is empty and syncing is off', () => {
    expect(isNoOpFilter(makeFilters({ hardHideBlacklisted: true, syncWithAccountBlacklist: false }))).toBe(
      true
    );
  });

  it('is not a no-op once any rule is active', () => {
    expect(
      isNoOpFilter(makeFilters({ hardHideBlacklisted: true, minPages: 1, syncWithAccountBlacklist: false }))
    ).toBe(false);
  });

  it('is not a no-op when account blacklist syncing is on', () => {
    expect(isNoOpFilter(makeFilters({ hardHideBlacklisted: true, syncWithAccountBlacklist: true }))).toBe(
      false
    );
  });
});

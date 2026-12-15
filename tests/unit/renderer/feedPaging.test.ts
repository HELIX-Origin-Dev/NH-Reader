import { describe, expect, it, vi } from 'vitest';
import { collectVisiblePage } from '../../../src/renderer/app/feedPaging';
import { makeFilters, makeSummaryWithTags } from '../../helpers/fixtures';
import type { NhGalleryListResponse } from '../../../src/shared/types';

function pageOf(tagIds: number[][], numPages: number): NhGalleryListResponse {
  return {
    result: tagIds.map((tags, i) => makeSummaryWithTags(tags, { id: 100 + i })),
    num_pages: numPages,
    per_page: 25,
  } as NhGalleryListResponse;
}

const hardFilters = makeFilters({ hardHideBlacklisted: true, syncWithAccountBlacklist: true });

describe('collectVisiblePage', () => {
  it('backfills from following pages until the visible target is filled', async () => {
    const fetchPage = vi.fn(async (page: number) => {
      if (page === 1) return pageOf([[7], [7], [1]], 5);
      if (page === 2) return pageOf([[2], [3]], 5);
      return pageOf([[4]], 5);
    });
    const out = await collectVisiblePage({
      startPage: 1,
      fetchPage,
      filters: hardFilters,
      accountBlacklistIds: [7],
      targetCount: 3,
    });
    expect(out.visible.map((g) => g.id)).toEqual([102, 100, 101]);
    expect(out.hiddenCount).toBe(2);
    expect(out.numPages).toBe(5);
    expect(out.endServerPage).toBe(2);
  });

  it('stops at the fetch budget instead of paging forever', async () => {
    const fetchPage = vi.fn(async () => pageOf([[7], [7]], 99));
    const out = await collectVisiblePage({
      startPage: 1,
      fetchPage,
      filters: hardFilters,
      accountBlacklistIds: [7],
      targetCount: 25,
      maxServerPages: 3,
    });
    expect(out.visible).toEqual([]);
    expect(out.hiddenCount).toBe(6);
    expect(fetchPage).toHaveBeenCalledTimes(3);
    expect(out.endServerPage).toBe(3);
  });

  it('stops when server pages run out', async () => {
    const fetchPage = vi.fn(async (page: number) => pageOf([[7]], page === 1 ? 2 : 2));
    const out = await collectVisiblePage({
      startPage: 1,
      fetchPage,
      filters: hardFilters,
      accountBlacklistIds: [7],
      targetCount: 25,
      maxServerPages: 10,
    });
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(out.endServerPage).toBe(2);
  });

  it('starts mid-feed (route page > 1) without the numPages guard blocking fetch 1', async () => {
    const fetchPage = vi.fn(async () => pageOf([[1], [2]], 9));
    const out = await collectVisiblePage({
      startPage: 5,
      fetchPage,
      filters: hardFilters,
      accountBlacklistIds: [],
      targetCount: 2,
    });
    expect(out.visible).toHaveLength(2);
    expect(out.endServerPage).toBe(5);
  });

  it('does not over-fetch when the first page already fills the target', async () => {
    const fetchPage = vi.fn(async () => pageOf([[1], [2], [3]], 4));
    const out = await collectVisiblePage({
      startPage: 1,
      fetchPage,
      filters: hardFilters,
      accountBlacklistIds: [],
      targetCount: 2,
    });
    expect(fetchPage).toHaveBeenCalledTimes(1);
    // Whole first server page is kept (no slicing mid-page).
    expect(out.visible).toHaveLength(3);
  });
});

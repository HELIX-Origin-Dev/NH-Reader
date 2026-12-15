import { describe, expect, it, vi } from 'vitest';
import { pickRandomGallery } from '../../../src/renderer/app/randomGallery';
import { makeDetail, makeFilters, makeTag } from '../../helpers/fixtures';

function detailWithTag(tagId: number) {
  return makeDetail({ tags: [makeTag({ id: tagId })] });
}

describe('pickRandomGallery', () => {
  it('returns the first random gallery that passes the filters', async () => {
    const good = detailWithTag(1);
    const getRandom = vi.fn(async () => good);
    const filters = makeFilters({ hardHideBlacklisted: true });
    const result = await pickRandomGallery({ api: { getRandom } } as never, filters, []);
    expect(result).toBe(good);
    expect(getRandom).toHaveBeenCalledTimes(1);
  });

  it('retries past blacklisted draws (account blacklist is honoured, unlike the site)', async () => {
    const blocked = detailWithTag(7);
    const good = detailWithTag(1);
    const draws = [blocked, blocked, good];
    const getRandom = vi.fn(async () => draws.shift() ?? good);
    const filters = makeFilters({ hardHideBlacklisted: true, syncWithAccountBlacklist: true });
    const result = await pickRandomGallery({ api: { getRandom } } as never, filters, [7]);
    expect(result).toBe(good);
    expect(getRandom).toHaveBeenCalledTimes(3);
  });

  it('retries past locally blacklisted tags', async () => {
    const blocked = detailWithTag(8);
    const good = detailWithTag(1);
    const draws = [blocked, good];
    const getRandom = vi.fn(async () => draws.shift() ?? good);
    const filters = makeFilters({
      hardHideBlacklisted: true,
      blacklistTags: [makeTag({ id: 8 })],
    });
    const result = await pickRandomGallery({ api: { getRandom } } as never, filters, []);
    expect(result).toBe(good);
    expect(getRandom).toHaveBeenCalledTimes(2);
  });

  it('gives up after maxAttempts instead of looping forever', async () => {
    const blocked = detailWithTag(7);
    const getRandom = vi.fn(async () => blocked);
    const filters = makeFilters({ hardHideBlacklisted: true, syncWithAccountBlacklist: true });
    const result = await pickRandomGallery({ api: { getRandom } } as never, filters, [7], 3);
    expect(result).toBeNull();
    expect(getRandom).toHaveBeenCalledTimes(3);
  });

  it('propagates endpoint failures to the caller', async () => {
    const getRandom = vi.fn(async () => {
      throw new Error('boom');
    });
    const filters = makeFilters({ hardHideBlacklisted: true });
    await expect(pickRandomGallery({ api: { getRandom } } as never, filters, [])).rejects.toThrow('boom');
  });
});

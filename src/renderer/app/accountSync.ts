import type { DesktopBridge } from '@shared/ipc';
import { computeBlacklistSync } from '@shared/filterEngine';
import type { FilterSettings, NhGallerySummary, NhTag } from '@shared/types';

/**
 * Global two-way account sync — the ONLY path by which local changes reach
 * the nhentai account. Everything done in the app (tag toggles, local
 * favourites) is local-only until the user runs this. That is deliberate:
 * day-to-day use makes zero account API calls, so the app never burns the
 * site's rate-limit budget on sync traffic — only the explicit sync does.
 *
 * Order matters:
 *  1. PUSH blacklist diffs (local blacklist tags missing on the account
 *     are added; locally-removed account tags are removed there).
 *     Filter blocks never sync — only the blacklist proper does.
 *  2. PULL the account blacklist and merge it into the local blacklist
 *     list (account objects win); pulled tags leave the filter lists
 *     (blacklisted tags are unselectable as filters); exemptions for
 *     tags no longer on the account are pruned.
 *  3. Favourites union-merge both ways: local favourites missing on the
 *     account are pushed; account favourites missing locally are added
 *     as local favourites. Removals are deliberately not propagated —
 *     a missing local favourite can't be distinguished from an
 *     account-side favourite not yet pulled.
 *
 * Collections, reading history and offline downloads have no account
 * counterpart and stay local-only. Throws `Error('not-signed-in')` when
 * there is no authenticated session.
 */
export interface AccountSyncResult {
  /** Filter settings to persist (merged blacklist + pruned exemptions). */
  filters: FilterSettings;
  /** Tags on the account blacklist after sync. */
  accountTagCount: number;
  favouritesPushed: number;
  favouritesPulled: number;
}

type SyncBridge = Pick<DesktopBridge, 'auth' | 'library'>;

const MAX_FAVORITE_PAGES = 20;

export async function syncAccount(
  bridge: SyncBridge,
  filters: FilterSettings
): Promise<AccountSyncResult> {
  const state = await bridge.auth.getState();
  if (!state.isAuthenticated) throw new Error('not-signed-in');

  // ── Filters: push local diffs, then pull + merge ─────────────────────
  const { added, removed } = computeBlacklistSync(filters, state.accountBlacklistIds);
  if (added.length > 0 || removed.length > 0) {
    await bridge.auth.updateAccountBlacklist(added, removed);
  }
  const pulledTags: NhTag[] = await bridge.auth.syncBlacklist();
  const pulledIds = new Set(pulledTags.map((t) => t.id));
  const merged = new Map((filters.blacklistTags ?? []).map((t) => [t.id, t]));
  for (const tag of pulledTags) {
    merged.set(tag.id, { id: tag.id, type: tag.type, name: tag.name, slug: tag.slug });
  }
  const nextFilters: FilterSettings = {
    ...filters,
    blacklistTags: [...merged.values()],
    // Blacklisted tags are greyed out as filters — a pulled tag can no
    // longer sit in the filter lists.
    requiredTags: (filters.requiredTags ?? []).filter((t) => !pulledIds.has(t.id)),
    excludedTags: (filters.excludedTags ?? []).filter((t) => !pulledIds.has(t.id)),
    blacklistExemptions: (filters.blacklistExemptions ?? []).filter((id) => pulledIds.has(id)),
  };

  // ── Favourites: union-merge both ways ────────────────────────────────
  const accountFavourites: NhGallerySummary[] = [];
  for (let page = 1; page <= MAX_FAVORITE_PAGES; page++) {
    const res = await bridge.auth.getFavorites(page);
    accountFavourites.push(...(res.result ?? []));
    if (page >= (res.num_pages ?? 1)) break;
  }
  const accountFavIds = new Set(accountFavourites.map((g) => g.id));

  const library = await bridge.library.get();
  const localFavIds = new Set(library.localFavorites.map((f) => f.galleryId));

  let favouritesPushed = 0;
  for (const fav of library.localFavorites) {
    if (!accountFavIds.has(fav.galleryId)) {
      await bridge.auth.toggleFavorite(fav.galleryId, true);
      favouritesPushed++;
    }
  }

  let favouritesPulled = 0;
  for (const summary of accountFavourites) {
    if (!localFavIds.has(summary.id)) {
      await bridge.library.toggleLocalFavorite({
        galleryId: summary.id,
        title: summary.english_title || summary.japanese_title || `#${summary.id}`,
        thumbnailUrl: summary.thumbnailUrl ?? summary.thumbnail,
        numPages: summary.num_pages,
      });
      favouritesPulled++;
    }
  }

  return {
    filters: nextFilters,
    accountTagCount: pulledIds.size,
    favouritesPushed,
    favouritesPulled,
  };
}

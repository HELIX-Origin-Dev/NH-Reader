/**
 * Route model — pure parse/build for the hash-based router.
 *
 * The renderer is a single page inside Electron, so routing is hash-based:
 * every view is deep-linkable (`#/gallery/123`, `#/read/123/4?offline=1`),
 * shareable, and survives reloads without a server. Pure functions here —
 * the React subscription lives in `useRoute.ts` — so the parsing rules are
 * unit-testable without a DOM.
 *
 * Parsing is deliberately **tolerant**: malformed or unknown hashes fall back
 * to the dashboard rather than a dead screen, because the hash can arrive from
 * stale links, hand-editing, or future format changes.
 */
import type { NhSortOrder } from '@shared/types';

export type BrowseView =
  | { kind: 'popular' }
  | { kind: 'latest'; page: number }
  | { kind: 'search'; query: string; sort: NhSortOrder; page: number }
  | { kind: 'tag'; tagId: number; slug?: string; sort: NhSortOrder; page: number };

/** Library tabs addressable from the shell's sectioned navigation.
 *  Downloads graduated to its own destination page (route below);
 *  the legacy `?tab=downloads` hash still parses to it. */
export type LibraryTab = 'favourites' | 'downloaded' | 'history' | 'collections';

const LIBRARY_TABS: readonly LibraryTab[] = ['favourites', 'downloaded', 'history', 'collections'];
// Legacy `?tab=account` hashes parse to undefined -> favourites (unified tab).

export type Route =
  | { name: 'dashboard' }
  | { name: 'discover'; page?: number }
  | { name: 'library'; tab?: LibraryTab }
  | { name: 'downloads' }
  | { name: 'queue' }
  | { name: 'browse'; view: BrowseView }
  | { name: 'gallery'; galleryId: number }
  | { name: 'reader'; galleryId: number; page: number; offline: boolean }
  | { name: 'settings' };

export const LIBRARY_ROUTE: Route = { name: 'library' };

/** Landing route for empty/unknown hashes — the dashboard. */
export const DEFAULT_ROUTE: Route = { name: 'dashboard' };

const SORT_ORDERS: readonly NhSortOrder[] = [
  'date',
  'popular',
  'popular-today',
  'popular-week',
  'popular-month',
];

function toPositiveInt(raw: string | undefined): number | null {
  if (raw === undefined || !/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function pageFrom(query: URLSearchParams): number {
  return toPositiveInt(query.get('page') ?? undefined) ?? 1;
}

function sortFrom(query: URLSearchParams): NhSortOrder {
  const raw = query.get('sort');
  return SORT_ORDERS.includes(raw as NhSortOrder) ? (raw as NhSortOrder) : 'date';
}

/** Parse a `location.hash` value into a route. Never throws. */
export function parseRoute(hash: string): Route {
  const clean = hash.startsWith('#') ? hash.slice(1) : hash;
  const [pathPart, queryPart = ''] = clean.split('?');
  const query = new URLSearchParams(queryPart);
  const segments = pathPart.split('/').filter(Boolean).map(decodeURIComponent);

  switch (segments[0]) {
    case undefined:
      return DEFAULT_ROUTE;

    case 'dashboard':
      return { name: 'dashboard' };

    case 'discover':
      return { name: 'discover', page: pageFrom(query) };

    case 'library': {
      const tabParam = query.get('tab');
      if (tabParam === 'downloads') return { name: 'downloads' };
      const tab = LIBRARY_TABS.includes(tabParam as LibraryTab) ? (tabParam as LibraryTab) : undefined;
      return tab ? { name: 'library', tab } : LIBRARY_ROUTE;
    }

    case 'downloads':
      return { name: 'downloads' };

    case 'queue':
      return { name: 'queue' };

    case 'settings':
      return { name: 'settings' };

    case 'gallery': {
      const galleryId = toPositiveInt(segments[1]);
      return galleryId ? { name: 'gallery', galleryId } : DEFAULT_ROUTE;
    }

    case 'read': {
      const galleryId = toPositiveInt(segments[1]);
      if (!galleryId) return DEFAULT_ROUTE;
      return {
        name: 'reader',
        galleryId,
        page: toPositiveInt(segments[2]) ?? 1,
        offline: query.get('offline') === '1',
      };
    }

    case 'browse': {
      switch (segments[1]) {
        case undefined:
        case 'popular':
          return { name: 'browse', view: { kind: 'popular' } };
        case 'latest':
          return { name: 'browse', view: { kind: 'latest', page: pageFrom(query) } };
        case 'search':
          return {
            name: 'browse',
            view: {
              kind: 'search',
              query: query.get('q') ?? '',
              sort: sortFrom(query),
              page: pageFrom(query),
            },
          };
        case 'tag': {
          const tagId = toPositiveInt(segments[2]) ?? 0;
          const slug = query.get('tslug')?.trim() || undefined;
          return tagId > 0 || slug
            ? { name: 'browse', view: { kind: 'tag', tagId, slug, sort: sortFrom(query), page: pageFrom(query) } }
            : DEFAULT_ROUTE;
        }
        default:
          return { name: 'browse', view: { kind: 'popular' } };
      }
    }

    default:
      return DEFAULT_ROUTE;
  }
}

/** The inverse of `parseRoute` — what to write to `location.hash`. */
export function routeToHash(route: Route): string {
  switch (route.name) {
    case 'dashboard':
      return '#/dashboard';
    case 'discover':
      return route.page && route.page > 1 ? `#/discover?page=${route.page}` : '#/discover';
    case 'library':
      return route.tab ? `#/library?tab=${route.tab}` : '#/library';
    case 'downloads':
      return '#/downloads';
    case 'queue':
      return '#/queue';
    case 'settings':
      return '#/settings';
    case 'gallery':
      return `#/gallery/${route.galleryId}`;
    case 'reader': {
      const offline = route.offline ? '?offline=1' : '';
      return `#/read/${route.galleryId}/${route.page}${offline}`;
    }
    case 'browse': {
      const view = route.view;
      switch (view.kind) {
        case 'popular':
          return '#/browse/popular';
        case 'latest':
          return `#/browse/latest?page=${view.page}`;
        case 'search': {
          const params = new URLSearchParams({
            q: view.query,
            sort: view.sort,
            page: String(view.page),
          });
          return `#/browse/search?${params.toString()}`;
        }
        case 'tag': {
          const params = new URLSearchParams({ sort: view.sort, page: String(view.page) });
          if (view.slug) params.set('tslug', view.slug);
          return `#/browse/tag/${view.tagId}?${params.toString()}`;
        }
      }
    }
  }
}

/**
 * Identity key of a route *surface* (not the exact route): used to key the
 * page-level ErrorBoundary so it remounts when the surface changes but NOT
 * on in-surface changes like reader page turns or browse pagination —
 * remounting on those refetches content and resets scroll (the webtoon
 * scroll wig-out). Reader surfaces split by gallery + online/offline.
 */
export function surfaceKey(route: Route): string {
  switch (route.name) {
    case 'reader':
      return `reader:${route.galleryId}:${route.offline ? 'offline' : 'online'}`;
    case 'gallery':
      return `gallery:${route.galleryId}`;
    case 'browse':
      return `browse:${route.view.kind}`;
    default:
      return route.name;
  }
}

/**
 * Which dock pane is active for a route. Browse merged into Discover
 * (Phase 2 five-pane consolidation): browse views, gallery, and reader all
 * belong to the Discover pane; the `#/browse/...` routes keep working as
 * Discover sub-views reached via the sub-tabs.
 */
export function navSectionFor(
  route: Route
): 'dashboard' | 'discover' | 'library' | 'downloads' | 'settings' {
  switch (route.name) {
    case 'dashboard':
      return 'dashboard';
    case 'library':
      return 'library';
    case 'downloads':
    case 'queue':
      return 'downloads';
    case 'settings':
      return 'settings';
    default:
      return 'discover';
  }
}

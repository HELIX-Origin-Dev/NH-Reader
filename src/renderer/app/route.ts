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
 * to the library rather than a dead screen, because the hash can arrive from
 * stale links, hand-editing, or future format changes.
 */
import type { NhSortOrder } from '@shared/types';

export type BrowseView =
  | { kind: 'popular' }
  | { kind: 'latest'; page: number }
  | { kind: 'search'; query: string; sort: NhSortOrder; page: number }
  | { kind: 'tag'; tagId: number; sort: NhSortOrder; page: number };

export type Route =
  | { name: 'library' }
  | { name: 'browse'; view: BrowseView }
  | { name: 'gallery'; galleryId: number }
  | { name: 'reader'; galleryId: number; page: number; offline: boolean }
  | { name: 'settings' };

export const LIBRARY_ROUTE: Route = { name: 'library' };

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
    case 'library':
      return LIBRARY_ROUTE;

    case 'settings':
      return { name: 'settings' };

    case 'gallery': {
      const galleryId = toPositiveInt(segments[1]);
      return galleryId ? { name: 'gallery', galleryId } : LIBRARY_ROUTE;
    }

    case 'read': {
      const galleryId = toPositiveInt(segments[1]);
      if (!galleryId) return LIBRARY_ROUTE;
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
          const tagId = toPositiveInt(segments[2]);
          return tagId
            ? { name: 'browse', view: { kind: 'tag', tagId, sort: sortFrom(query), page: pageFrom(query) } }
            : LIBRARY_ROUTE;
        }
        default:
          return { name: 'browse', view: { kind: 'popular' } };
      }
    }

    default:
      return LIBRARY_ROUTE;
  }
}

/** The inverse of `parseRoute` — what to write to `location.hash`. */
export function routeToHash(route: Route): string {
  switch (route.name) {
    case 'library':
      return '#/library';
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
          return `#/browse/tag/${view.tagId}?${params.toString()}`;
        }
      }
    }
  }
}

/**
 * Which sidebar entry is active for a route. Gallery and reader views belong
 * to the browse surface, since that is where galleries are found.
 */
export function navSectionFor(route: Route): 'library' | 'browse' | 'settings' {
  switch (route.name) {
    case 'library':
      return 'library';
    case 'settings':
      return 'settings';
    default:
      return 'browse';
  }
}

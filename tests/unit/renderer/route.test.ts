import { describe, expect, it } from 'vitest';

import {
  DEFAULT_ROUTE,
  LIBRARY_ROUTE,
  navSectionFor,
  parseRoute,
  routeToHash,
  surfaceKey,
  type Route,
} from '../../../src/renderer/app/route';

describe('parseRoute', () => {
  it('maps the bare forms to the dashboard landing', () => {
    expect(parseRoute('')).toEqual(DEFAULT_ROUTE);
    expect(parseRoute('#')).toEqual(DEFAULT_ROUTE);
    expect(parseRoute('#/')).toEqual(DEFAULT_ROUTE);
    expect(parseRoute('#/dashboard')).toEqual({ name: 'dashboard' });
    expect(parseRoute('#/library')).toEqual(LIBRARY_ROUTE);
  });

  it('parses discover pages and library tabs', () => {
    expect(parseRoute('#/discover')).toEqual({ name: 'discover', page: 1 });
    expect(parseRoute('#/discover?page=4')).toEqual({ name: 'discover', page: 4 });
    expect(parseRoute('#/library?tab=downloads')).toEqual({ name: 'library', tab: 'downloads' });
    expect(parseRoute('#/library?tab=bogus')).toEqual(LIBRARY_ROUTE);
  });

  it('parses settings', () => {
    expect(parseRoute('#/settings')).toEqual({ name: 'settings' });
  });

  it('parses settings with the filters-window deep link', () => {
    expect(parseRoute('#/settings?filters=1')).toEqual({ name: 'settings', openFilters: true });
    expect(parseRoute('#/settings?filters=0')).toEqual({ name: 'settings' });
  });

  it('no longer has a filters page route (filters live in a Settings child window)', () => {
    expect(parseRoute('#/filters')).toEqual({ name: 'dashboard' });
  });

  it('parses gallery routes', () => {
    expect(parseRoute('#/gallery/123')).toEqual({ name: 'gallery', galleryId: 123 });
  });

  it('parses reader routes with page and offline flag', () => {
    expect(parseRoute('#/read/123/4?offline=1')).toEqual({
      name: 'reader',
      galleryId: 123,
      page: 4,
      offline: true,
    });
    expect(parseRoute('#/read/123')).toEqual({
      name: 'reader',
      galleryId: 123,
      page: 1,
      offline: false,
    });
  });

  it('parses the four browse views', () => {
    expect(parseRoute('#/browse')).toEqual({ name: 'browse', view: { kind: 'popular' } });
    expect(parseRoute('#/browse/popular')).toEqual({ name: 'browse', view: { kind: 'popular' } });
    expect(parseRoute('#/browse/latest?page=3')).toEqual({
      name: 'browse',
      view: { kind: 'latest', page: 3 },
    });
    expect(parseRoute('#/browse/search?q=tag%3Atest&sort=popular&page=2')).toEqual({
      name: 'browse',
      view: { kind: 'search', query: 'tag:test', sort: 'popular', page: 2 },
    });
    expect(parseRoute('#/browse/tag/42?sort=popular-week&page=5')).toEqual({
      name: 'browse',
      view: { kind: 'tag', tagId: 42, sort: 'popular-week', page: 5 },
    });
  });

  it('falls back to the dashboard on malformed input — never a dead screen', () => {
    for (const hash of [
      '#/gallery/abc',
      '#/gallery/-1',
      '#/gallery/',
      '#/read/0/2',
      '#/browse/tag/xyz',
      '#/definitely-not-a-route',
    ]) {
      expect(parseRoute(hash), hash).toEqual(DEFAULT_ROUTE);
    }
  });

  it('applies documented defaults: page 1, sort date', () => {
    expect(parseRoute('#/browse/latest')).toEqual({
      name: 'browse',
      view: { kind: 'latest', page: 1 },
    });
    expect(parseRoute('#/browse/search?q=x&sort=bogus&page=0')).toEqual({
      name: 'browse',
      view: { kind: 'search', query: 'x', sort: 'date', page: 1 },
    });
  });
});

describe('routeToHash', () => {
  const cases: Array<[Route, string]> = [
    [{ name: 'dashboard' }, '#/dashboard'],
    [{ name: 'discover' }, '#/discover'],
    [{ name: 'discover', page: 3 }, '#/discover?page=3'],
    [{ name: 'library' }, '#/library'],
    [{ name: 'library', tab: 'history' }, '#/library?tab=history'],
    [{ name: 'settings' }, '#/settings'],
    [{ name: 'settings', openFilters: true }, '#/settings?filters=1'],
    [{ name: 'gallery', galleryId: 123 }, '#/gallery/123'],
    [{ name: 'reader', galleryId: 7, page: 2, offline: true }, '#/read/7/2?offline=1'],
    [{ name: 'reader', galleryId: 7, page: 2, offline: false }, '#/read/7/2'],
    [{ name: 'browse', view: { kind: 'popular' } }, '#/browse/popular'],
    [{ name: 'browse', view: { kind: 'latest', page: 3 } }, '#/browse/latest?page=3'],
  ];

  it.each(cases)('builds %o', (route, expected) => {
    expect(routeToHash(route)).toBe(expected);
  });

  it('round-trips every route through parse', () => {
    const routes: Route[] = [
      { name: 'dashboard' },
      { name: 'discover', page: 2 },
      { name: 'library' },
      { name: 'library', tab: 'downloads' },
      { name: 'settings' },
      { name: 'settings', openFilters: true },
      { name: 'gallery', galleryId: 1 },
      { name: 'reader', galleryId: 2, page: 3, offline: true },
      { name: 'reader', galleryId: 2, page: 3, offline: false },
      { name: 'browse', view: { kind: 'popular' } },
      { name: 'browse', view: { kind: 'latest', page: 9 } },
      { name: 'browse', view: { kind: 'search', query: 'a b/c?d', sort: 'popular', page: 2 } },
      { name: 'browse', view: { kind: 'tag', tagId: 55, sort: 'popular-month', page: 4 } },
    ];
    for (const route of routes) {
      expect(parseRoute(routeToHash(route)), JSON.stringify(route)).toEqual(route);
    }
  });
});

describe('surfaceKey', () => {
  it('is stable across reader page turns (no remount per page)', () => {
    const a = surfaceKey({ name: 'reader', galleryId: 9, page: 1, offline: false });
    const b = surfaceKey({ name: 'reader', galleryId: 9, page: 12, offline: false });
    expect(a).toBe(b);
  });

  it('distinguishes gallery, offline state and surface kind', () => {
    expect(surfaceKey({ name: 'reader', galleryId: 9, page: 1, offline: true })).not.toBe(
      surfaceKey({ name: 'reader', galleryId: 9, page: 1, offline: false })
    );
    expect(surfaceKey({ name: 'gallery', galleryId: 9 })).toBe('gallery:9');
    expect(surfaceKey({ name: 'browse', view: { kind: 'search', query: 'x', sort: 'date', page: 3 } })).toBe(
      'browse:search'
    );
    expect(surfaceKey({ name: 'dashboard' })).toBe('dashboard');
    expect(surfaceKey({ name: 'library', tab: 'history' })).toBe('library');
  });
});

describe('navSectionFor', () => {
  it('groups gallery and reader under browse', () => {
    expect(navSectionFor({ name: 'dashboard' })).toBe('dashboard');
    expect(navSectionFor({ name: 'discover' })).toBe('discover');
    expect(navSectionFor({ name: 'library' })).toBe('library');
    expect(navSectionFor({ name: 'settings' })).toBe('settings');
    expect(navSectionFor({ name: 'settings', openFilters: true })).toBe('settings');
    expect(navSectionFor({ name: 'gallery', galleryId: 1 })).toBe('browse');
    expect(navSectionFor({ name: 'reader', galleryId: 1, page: 1, offline: false })).toBe('browse');
    expect(navSectionFor({ name: 'browse', view: { kind: 'popular' } })).toBe('browse');
  });
});

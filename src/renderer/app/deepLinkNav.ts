import { parseDeepLink } from '@shared/deepLink';
import { navigate } from './useRoute';

/**
 * Shared deep-link navigation (OS `nhreader://` links and pasted
 * nhentai.net URLs in the Browse search field): gallery → gallery
 * page, search → browse search, tag slug → tag view (numeric slugs
 * are ids already; others resolve through cached autocomplete with
 * a search fallback).
 */
export function navigateForDeepLink(url: string): void {
  const target = parseDeepLink(url);
  if (!target) return;
  if (target.kind === 'gallery') {
    navigate({ name: 'gallery', galleryId: target.galleryId });
    return;
  }
  if (target.kind === 'search') {
    navigate({ name: 'browse', view: { kind: 'search', query: target.query, sort: 'date', page: 1 } });
    return;
  }
  // Tag slug
  if (/^\d+$/.test(target.slug)) {
    navigate({ name: 'browse', view: { kind: 'tag', tagId: Number(target.slug), sort: 'date', page: 1 } });
    return;
  }
  const desktop = window.desktop;
  if (!desktop) return;
  void desktop.api
    .autocompleteTags(target.slug, 'tag', 10)
    .then((tags) => {
      const hit = tags.find((tag) => tag.slug === target.slug) ?? tags[0];
      if (hit) {
        navigate({ name: 'browse', view: { kind: 'tag', tagId: hit.id, sort: 'date', page: 1 } });
      } else {
        navigate({ name: 'browse', view: { kind: 'search', query: target.slug, sort: 'date', page: 1 } });
      }
    })
    .catch(() =>
      navigate({ name: 'browse', view: { kind: 'search', query: target.slug, sort: 'date', page: 1 } })
    );
}

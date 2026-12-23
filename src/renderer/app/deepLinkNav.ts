import { parseDeepLink } from '@shared/deepLink';
import { navigate } from './useRoute';

/**
 * Shared pasted-URL navigation (nhentai.net URLs pasted into the
 * Browse search field): gallery → gallery
 * page, search → browse search, tag slug → tag view (numeric slugs
 * are ids already; others resolve through the local tag catalogue, or
 * carry the slug into the tag view to resolve via the web tag page).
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
  const bySlug = () =>
    navigate({ name: 'browse', view: { kind: 'tag', tagId: 0, slug: target.slug, sort: 'date', page: 1 } });
  if (!desktop) {
    bySlug();
    return;
  }
  // Local catalogue first (no network): a harvested tag resolves by id.
  // Otherwise the tag view carries the slug and resolves it by loading the
  // web tag page itself — still no content API call.
  void desktop.api
    .autocompleteTags(target.slug, 'tag', 10)
    .then((tags) => {
      const hit = tags.find((tag) => tag.slug === target.slug);
      if (hit) {
        navigate({ name: 'browse', view: { kind: 'tag', tagId: hit.id, sort: 'date', page: 1 } });
      } else {
        bySlug();
      }
    })
    .catch(() => bySlug());
}

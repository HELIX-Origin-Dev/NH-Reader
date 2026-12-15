/**
 * Deep-link parsing — nhentai.net URLs and our own `nhreader://`
 * scheme, shared by the main process (OS registration/argv delivery)
 * and the renderer (global-search pasted URLs, deep-link events).
 *
 * Pure and isomorphic: no Electron, no DOM beyond `URL`.
 */

/** Custom URL scheme the app registers (opt-in, see settings). */
export const DEEP_LINK_SCHEME = 'nhreader';

export type DeepLinkTarget =
  | { kind: 'gallery'; galleryId: number }
  | { kind: 'tagSlug'; slug: string }
  | { kind: 'search'; query: string };

const NHENTAI_HOSTS = new Set(['nhentai.net', 'www.nhentai.net']);

function positiveInt(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function fromPathname(pathname: string): DeepLinkTarget | null {
  const segments = pathname.split('/').filter(Boolean).map((s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  });
  switch (segments[0]) {
    case 'g': {
      const galleryId = positiveInt(segments[1]);
      return galleryId ? { kind: 'gallery', galleryId } : null;
    }
    case 'tag': {
      const slug = segments[1]?.trim().toLowerCase();
      return slug ? { kind: 'tagSlug', slug } : null;
    }
    case 'search': {
      const query = segments.slice(1).join(' ').trim();
      return query ? { kind: 'search', query } : null;
    }
    default:
      return null;
  }
}

/**
 * Parse a pasted nhentai.net URL or a `nhreader://` deep link into an
 * in-app target. Returns null for anything else (including look-alike
 * hosts such as `nhentai.net.evil.example`).
 */
export function parseDeepLink(input: string): DeepLinkTarget | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Our own scheme: nhreader:g/123, nhreader://g/123, nhreader://search?q=x
  if (trimmed.toLowerCase().startsWith(`${DEEP_LINK_SCHEME}:`)) {
    const rest = trimmed.slice(DEEP_LINK_SCHEME.length + 1).replace(/^\/\//, '');
    try {
      const url = new URL(`https://app.invalid/${rest}`);
      const fromPath = fromPathname(url.pathname);
      if (fromPath) return fromPath;
      if (url.pathname.startsWith('/search')) {
        const q = url.searchParams.get('q')?.trim();
        if (q) return { kind: 'search', query: q };
      }
      return null;
    } catch {
      return null;
    }
  }

  // Bare host pastes ("nhentai.net/g/123") get a scheme for URL parsing.
  const candidate = /^(?:www\.)?nhentai\.net\//i.test(trimmed) ? `https://${trimmed}` : trimmed;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (!NHENTAI_HOSTS.has(url.hostname.toLowerCase())) return null;
  const fromPath = fromPathname(url.pathname);
  if (fromPath) return fromPath;
  if (url.pathname.startsWith('/search')) {
    const q = url.searchParams.get('q')?.trim();
    if (q) return { kind: 'search', query: q };
  }
  return null;
}

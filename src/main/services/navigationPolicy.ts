/**
 * Navigation policy for the app windows — pure decisions, no Electron,
 * so the rules are unit-testable without a running app.
 *
 * The renderer is local content (the Vite dev server in development,
 * `dist/index.html`/`app.asar` when packaged, plus `nh-local://`
 * offline pages). Anything else trying to navigate the window away is
 * not part of the app surface: block it in `will-navigate`, and route
 * genuine external http(s) links to the OS browser instead — unless
 * AdShield says the URL is an ad/tracker, in which case swallow it.
 */

/** Schemes that are always part of the app's own surface. */
const ALLOWED_PREFIXES = ['file:', 'nh-local:', 'data:', 'blob:'] as const;

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * True when a top-level navigation stays inside the app: the blank
 * page, local files, offline pages, or the Vite dev server origin
 * (exact origin match — a look-alike host such as
 * `localhost:5174.evil.example` must not pass a prefix check).
 */
export function isAllowedNavigation(url: string, devRendererUrl: string | null): boolean {
  if (!url || url === 'about:blank') return true;
  if (ALLOWED_PREFIXES.some((prefix) => url.startsWith(prefix))) return true;
  if (devRendererUrl) {
    const devOrigin = originOf(devRendererUrl);
    if (devOrigin && originOf(url) === devOrigin) return true;
  }
  return false;
}

/** True for genuine external web links that belong in the OS browser. */
export function shouldOpenExternal(url: string): boolean {
  return url.startsWith('https://') || url.startsWith('http://');
}

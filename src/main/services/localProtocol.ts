/**
 * `nh-local://` protocol — serves downloaded pages/covers to the renderer.
 *
 * Two URL shapes are produced by `downloadService`:
 *   nh-local://page/<encodeURIComponent(absFilePath)>          folder downloads
 *   nh-local://cbz/<encodeURIComponent(absCbzPath)>?entry=…    CBZ archives
 *
 * CBZ pages stream straight out of the archive via `readCbzEntry` (no
 * extraction); folder pages are fetched from disk by Electron's `net`.
 *
 * Security: the decoded path must resolve inside one of the allowed roots
 * (app data dir, the configured download dir, or a known download's output
 * path) — the renderer can never use this scheme to read arbitrary files.
 * The Electron touchpoints (`protocol.handle`, `net.fetch`) are injected so
 * the parsing/authorization logic is unit-testable without Electron.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readCbzEntry } from './cbzReader';

/** Custom scheme name shared by registration and handling. */
export const LOCAL_SCHEME = 'nh-local';

export type ParsedLocalRequest =
  | { kind: 'page'; filePath: string }
  | { kind: 'cbz'; filePath: string; entry: string };

export interface LocalProtocolDeps {
  /** `protocol.handle` from Electron. */
  handle: (scheme: string, handler: (request: { url: string }) => Promise<Response>) => void;
  /** `net.fetch` from Electron, bound. */
  fetchFile: (fileUrl: string) => Promise<Response>;
  /** Roots a requested path may live under; re-evaluated per request. */
  allowedRoots: () => string[];
  /** CBZ entry reader; injectable for tests. Defaults to the real reader. */
  readEntry?: typeof readCbzEntry;
  /** Existence probe; injectable for tests. Defaults to `fs.existsSync`. */
  exists?: (filePath: string) => boolean;
}

/**
 * Parse a `nh-local://` URL into a local file request. The download service
 * embeds the absolute path as a single encoded path segment behind the
 * `page`/`cbz` host, so decoding the pathname restores the OS path.
 */
export function parseLocalRequest(rawUrl: string): ParsedLocalRequest | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== `${LOCAL_SCHEME}:`) return null;

  const encoded = url.pathname.replace(/^\/+/, '');
  if (!encoded) return null;
  let filePath: string;
  try {
    filePath = decodeURIComponent(encoded);
  } catch {
    return null;
  }
  if (!filePath) return null;

  if (url.hostname === 'page') return { kind: 'page', filePath };
  if (url.hostname === 'cbz') {
    return { kind: 'cbz', filePath, entry: url.searchParams.get('entry') ?? '' };
  }
  return null;
}

/** True when `resolved` is one of `roots` or lives underneath it. */
export function isPathUnderRoots(resolved: string, roots: string[]): boolean {
  const target = path.resolve(resolved);
  for (const root of roots) {
    if (!root) continue;
    const relative = path.relative(path.resolve(root), target);
    if (relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))) {
      return true;
    }
  }
  return false;
}

/** Serve one `nh-local://` request. Never throws — failures are Responses. */
export async function handleLocalRequest(
  rawUrl: string,
  deps: Omit<LocalProtocolDeps, 'handle'>
): Promise<Response> {
  const request = parseLocalRequest(rawUrl);
  if (!request) return new Response('Bad Request', { status: 400 });

  const resolved = path.resolve(request.filePath);
  const exists = deps.exists ?? fs.existsSync;
  if (!isPathUnderRoots(resolved, deps.allowedRoots()) || !exists(resolved)) {
    return new Response('Forbidden', { status: 403 });
  }

  if (request.kind === 'cbz') {
    if (!resolved.toLowerCase().endsWith('.cbz') || !request.entry) {
      return new Response('Bad Request', { status: 400 });
    }
    try {
      const readEntry = deps.readEntry ?? readCbzEntry;
      const result = await readEntry(resolved, request.entry);
      if (!result) return new Response('Not Found', { status: 404 });
      return new Response(new Uint8Array(result.data), {
        status: 200,
        headers: {
          'Content-Type': result.mimeType,
          'Cache-Control': 'private, max-age=3600',
        },
      });
    } catch {
      return new Response('CBZ Read Error', { status: 500 });
    }
  }

  return deps.fetchFile(pathToFileURL(resolved).toString());
}

/** Register the scheme handler with Electron's protocol module. */
export function registerLocalProtocol(deps: LocalProtocolDeps): void {
  deps.handle(LOCAL_SCHEME, (request) => handleLocalRequest(request.url, deps));
}

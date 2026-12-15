/**
 * AdShield — request interception: ads, popunder networks, trackers.
 *
 * Behaviour notes (ported semantics — see ROADMAP "port behaviour"):
 *
 * Two blocking layers, in this order:
 *   1. **Hard rules** — always on: nhentai's first-party `/api/v2/zones*`
 *      ad/popunder endpoints and known adult-ad network hosts.
 *   2. **List engine** — `@ghostery/adblocker-electron` (EasyList + EasyPrivacy),
 *      loaded in the background so startup never waits on the network. When it
 *      is unavailable (offline, broken install) the hard rules are the floor.
 *
 * Two behaviours that exist for real reasons:
 *   - **One unified `onBeforeRequest` listener.** Electron permits a single
 *     listener per event per session — a later registration *replaces* the
 *     earlier one. Letting the engine install its own listener would silently
 *     delete the hard rules, so the engine is consulted via `match()` from
 *     inside our listener instead.
 *   - **Localhost is never blocked** (`http://localhost:*`,
 *     `http://127.0.0.1:*`): dev servers and local bridges must keep working.
 *
 * Sessions (main window, auth window) all attach through `attachToSession`.
 * The auth session is deliberately covered too — the allowlists for login and
 * Cloudflare modals are window-policy, not ad-policy.
 *
 * Everything Electron is behind structural types (`SessionLike`) and the list
 * engine behind an injected loader, so this file's behaviour is unit-testable
 * without Electron, without a network, and on any OS.
 */
import type { AdShieldStats } from '../../shared/types';

// ── List engine (dependency inversion) ───────────────────────────────────

/** The slice of `@ghostery/adblocker-electron`'s engine we rely on. */
export interface ListEngine {
  match(request: EngineRequest): { match: boolean };
}

export interface EngineRequest {
  url: string;
  sourceUrl: string;
  type: string;
}

/** Produces the list engine, or `null` when it cannot be loaded. */
export type ListEngineLoader = () => Promise<ListEngine | null>;

// ── Session plumbing (structural subset of Electron's Session) ──────────

export interface BeforeRequestDetails {
  url: string;
  referrer?: string;
  resourceType: string;
}

export interface BeforeSendHeadersDetails {
  url: string;
  requestHeaders: Record<string, string>;
}

export interface SessionLike {
  webRequest: {
    onBeforeRequest(
      filter: { urls: string[] },
      listener: (
        details: BeforeRequestDetails,
        callback: (result: { cancel: boolean }) => void
      ) => void
    ): void;
    onBeforeSendHeaders(
      filter: { urls: string[] },
      listener: (
        details: BeforeSendHeadersDetails,
        callback: (result: { requestHeaders: Record<string, string> }) => void
      ) => void
    ): void;
  };
}

// ── Rules ─────────────────────────────────────────────────────────────────

/**
 * Adult ad / popunder network hosts. Subdomains match, lookalikes do not:
 * `(^|\.)exoclick\.com$` matches `a.exoclick.com`, not `notexoclick.com` or
 * `exoclick.com.evil.test`.
 */
const BLOCKED_HOST_PATTERNS: RegExp[] = [
  /(^|\.)exoclick\.com$/i,
  /(^|\.)exosrv\.com$/i,
  /(^|\.)juicyads\.com$/i,
  /(^|\.)trafficjunky\.net$/i,
  /(^|\.)trafficjunky\.com$/i,
  /(^|\.)trafficstars\.com$/i,
  /(^|\.)popads\.net$/i,
  /(^|\.)popcash\.net$/i,
  /(^|\.)propellerads\.com$/i,
  /(^|\.)hilltopads\.net$/i,
  /(^|\.)clickadu\.com$/i,
  /(^|\.)adspyglass\.com$/i,
  /(^|\.)a-ads\.com$/i,
  /(^|\.)doubleclick\.net$/i,
  /(^|\.)googlesyndication\.com$/i,
  /(^|\.)google-analytics\.com$/i,
  /(^|\.)googletagmanager\.com$/i,
  /(^|\.)tsyndicate\.com$/i,
  /(^|\.)realsrv\.com$/i,
  /(^|\.)magsrv\.com$/i,
  /(^|\.)pemsrv\.com$/i,
  /(^|\.)chaturbate\.com$/i,
  /(^|\.)stripchat\.com$/i,
  /(^|\.)bongacams\.com$/i,
];

/** The site's own ad-feed endpoint — blocked first-party. */
const FIRST_PARTY_AD_URL_PATTERN =
  /^https?:\/\/(?:www\.)?nhentai\.net\/api\/v2\/zones(?:\/|\?|$)/i;

/** Dev servers and local bridges must never be starved by rules. */
function isLocalHostUrl(url: string): boolean {
  return url.startsWith('http://localhost:') || url.startsWith('http://127.0.0.1:');
}

// ── Service ───────────────────────────────────────────────────────────────

export interface AdShieldOptions {
  /** Fires with the fresh stats after every state change (blocks, toggles). */
  onUpdate?: (stats: AdShieldStats) => void;
  /** Defaults to the Ghostery loader. Tests inject a stub. */
  loadEngine?: ListEngineLoader;
}

const MAX_RECENT_DOMAINS = 12;

export class AdShieldService {
  private enabled = true;
  private blockedCount = 0;
  private recentDomains: string[] = [];
  private engine: ListEngine | null = null;
  private engineLoading = false;
  private engineLoadFailed = false;
  private attachedCount = 0;
  private readonly attached = new WeakSet<SessionLike>();
  private readonly onUpdate?: (stats: AdShieldStats) => void;
  private readonly loadEngine: ListEngineLoader;

  constructor(options: AdShieldOptions = {}) {
    this.onUpdate = options.onUpdate;
    this.loadEngine = options.loadEngine ?? loadPrebuiltEngine;
  }

  // ── Rules (pure decision — no counting) ─────────────────────────────────

  /**
   * True when the URL is blocked by the hard rules. Deliberately does not
   * record stats: callers ask this about arbitrary URLs (validation, policy),
   * and only requests the listener actually cancels count as blocks.
   */
  isUrlBlocked(url: string): boolean {
    if (!this.enabled) return false;
    if (isLocalHostUrl(url)) return false;
    if (FIRST_PARTY_AD_URL_PATTERN.test(url)) return true;
    try {
      const host = new URL(url).hostname;
      return BLOCKED_HOST_PATTERNS.some((rx) => rx.test(host));
    } catch {
      return false; // malformed URL — fail open
    }
  }

  // ── Session wiring ──────────────────────────────────────────────────────

  /**
   * Attach the unified request policy to a session. Idempotent per session.
   * Starts the list-engine load once; a failed load retries on the next
   * attach (so a later auth window can still pick it up).
   */
  attachToSession(sess: SessionLike): void {
    if (this.attached.has(sess)) return;
    this.attached.add(sess);
    this.attachedCount += 1;

    // Single unified listener — see the file header: Electron replaces
    // listeners rather than composing them, so everything goes through here.
    sess.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
      if (!this.enabled || isLocalHostUrl(details.url)) {
        callback({ cancel: false });
        return;
      }

      // Layer 1 — hard rules.
      if (this.isUrlBlocked(details.url)) {
        this.recordBlock(details.url);
        callback({ cancel: true });
        return;
      }

      // Layer 2 — EasyList/EasyPrivacy engine, once loaded.
      if (this.engine) {
        try {
          const hit = this.engine.match({
            url: details.url,
            sourceUrl: details.referrer ?? '',
            type: details.resourceType,
          });
          if (hit.match) {
            this.recordBlock(details.url);
            callback({ cancel: true });
            return;
          }
        } catch {
          // A malformed request must never break the page — fail open.
        }
      }

      callback({ cancel: false });
    });

    // Referer hygiene: nhentai CDN requests without a Referer are often
    // rejected; synthesise the site root rather than losing the image.
    sess.webRequest.onBeforeSendHeaders(
      { urls: ['https://*.nhentai.net/*', 'https://nhentai.net/*'] },
      (details, callback) => {
        const headers = { ...details.requestHeaders };
        if (!headers['Referer'] && !headers['referer']) {
          headers['Referer'] = 'https://nhentai.net/';
        }
        callback({ requestHeaders: headers });
      }
    );

    this.ensureEngineLoading();
  }

  /**
   * Start the list-engine load once (concurrent calls share it). The
   * outcome is emitted so the topbar shield can flip green/red without
   * waiting for the next blocked request: a failed load (offline is
   * the normal case) marks the shield not-working until a later
   * attach/toggle retries successfully.
   */
  private ensureEngineLoading(): void {
    if (this.engine || this.engineLoading) return;
    this.engineLoading = true;
    this.engineLoadFailed = false;
    void this.loadEngine()
      .then((engine) => {
        if (engine) {
          this.engine = engine;
        } else {
          this.engineLoadFailed = true;
        }
      })
      .catch(() => {
        // Loader contract says it resolves null, but never trust that.
        this.engineLoadFailed = true;
      })
      .finally(() => {
        this.engineLoading = false;
        this.emit();
      });
  }

  // ── State ────────────────────────────────────────────────────────────────

  setEnabled(enabled: boolean): AdShieldStats {
    this.enabled = enabled;
    // Re-enabling retries a failed engine load (e.g. back online).
    if (enabled) this.ensureEngineLoading();
    this.emit();
    return this.getStats();
  }

  getStats(): AdShieldStats {
    return {
      enabled: this.enabled,
      // Working = on, wired into a session, and the engine load has not
      // failed. While the engine is still loading the hard rules are
      // already live, so that counts as working; a failed load (offline
      // lists) does not, until a retry succeeds.
      working: this.enabled && this.attachedCount > 0 && !this.engineLoadFailed,
      blockedCount: this.blockedCount,
      recentBlockedDomains: [...this.recentDomains],
    };
  }

  // ── Internals ───────────────────────────────────────────────────────────

  private recordBlock(url: string): void {
    this.blockedCount += 1;
    try {
      const host = new URL(url).hostname;
      // Label the site's own ad feed distinctly — "nhentai.net" alone hides
      // what was actually blocked.
      const entry = FIRST_PARTY_AD_URL_PATTERN.test(url) ? `${host}/api/v2/zones` : host;
      this.recentDomains = [entry, ...this.recentDomains.filter((d) => d !== entry)].slice(
        0,
        MAX_RECENT_DOMAINS
      );
    } catch {
      // Malformed URL — the block still counts, just without a domain entry.
    }
    this.emit();
  }

  private emit(): void {
    this.onUpdate?.(this.getStats());
  }
}

// ── Default engine loader ─────────────────────────────────────────────────

/**
 * Loads Ghostery's prebuilt EasyList + EasyPrivacy engine. Resolves `null`
 * when it cannot load — offline is the normal case for that, and the hard
 * rules keep working. Imported dynamically so this module never drags
 * Electron into test processes.
 */
export async function loadPrebuiltEngine(): Promise<ListEngine | null> {
  try {
    const { ElectronBlocker, Request } = await import('@ghostery/adblocker-electron');
    const blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetch);
    return {
      match: (request) => {
        try {
          const raw = Request.fromRawDetails({
            url: request.url,
            sourceUrl: request.sourceUrl,
            type: request.type as Parameters<typeof Request.fromRawDetails>[0]['type'],
          });
          return { match: blocker.match(raw).match };
        } catch {
          return { match: false };
        }
      },
    };
  } catch {
    return null;
  }
}

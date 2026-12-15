import { describe, expect, it, vi } from 'vitest';

import {
  AdShieldService,
  type EngineRequest,
  type ListEngine,
  type ListEngineLoader,
} from '../../../../src/main/services/adblocker';
import { FakeSession } from '../../../helpers/webRequestFake';
import type { AdShieldStats } from '../../../../src/shared/types';

// The default loader (`loadPrebuiltEngine`) pulls in Electron transitively and
// fetches lists from the network — it is never exercised here. Everything
// below injects engines/loaders instead.

function makeEngine(matches: (req: EngineRequest) => boolean): ListEngine {
  return { match: (req) => ({ match: matches(req) }) };
}

function makeDeferredLoader() {
  const state = {
    calls: 0,
    settle: null as null | {
      resolve: (e: ListEngine | null) => void;
      reject: (e: unknown) => void;
    },
  };
  const loader: ListEngineLoader = () => {
    state.calls += 1;
    return new Promise<ListEngine | null>((resolve, reject) => {
      state.settle = { resolve, reject };
    });
  };
  return {
    loader,
    /** How many times the service has asked for an engine. */
    get calls() {
      return state.calls;
    },
    /** Resolvers for the pending load — throws if the loader was never called. */
    get settle() {
      if (!state.settle) throw new Error('loader has not been called yet');
      return state.settle;
    },
  };
}

// ── Hard rules ────────────────────────────────────────────────────────────

describe('AdShieldService — hard rules', () => {
  it("blocks the site's own ad-feed endpoint first-party", () => {
    const shield = new AdShieldService();
    for (const url of [
      'https://nhentai.net/api/v2/zones',
      'https://nhentai.net/api/v2/zones/',
      'https://nhentai.net/api/v2/zones?foo=1',
      'https://www.nhentai.net/api/v2/zones',
      'HTTPS://NHENTAI.NET/API/V2/ZONES',
    ]) {
      expect(shield.isUrlBlocked(url), url).toBe(true);
    }
  });

  it('does not block lookalike API paths', () => {
    const shield = new AdShieldService();
    for (const url of [
      'https://nhentai.net/api/galleries/123',
      'https://nhentai.net/api/v2/zonesfoo',
      'https://evil.test/api/v2/zones',
    ]) {
      expect(shield.isUrlBlocked(url), url).toBe(false);
    }
  });

  it('blocks known ad network hosts and their subdomains', () => {
    const shield = new AdShieldService();
    for (const url of [
      'https://exoclick.com/popup.js',
      'https://a.b.exoclick.com/x',
      'https://googlesyndication.com/script.js',
      'https://cdn.popcash.net/ad',
    ]) {
      expect(shield.isUrlBlocked(url), url).toBe(true);
    }
  });

  it('does not block lookalike domains', () => {
    const shield = new AdShieldService();
    for (const url of [
      'https://notexoclick.com/thing',
      'https://exoclick.com.evil.test/thing',
      'https://myexoclick.com/thing',
    ]) {
      expect(shield.isUrlBlocked(url), url).toBe(false);
    }
  });

  it('never blocks localhost, even for a first-party ad path', () => {
    const shield = new AdShieldService();
    expect(shield.isUrlBlocked('http://localhost:5173/app.js')).toBe(false);
    expect(shield.isUrlBlocked('http://127.0.0.1:8000/api/v2/zones')).toBe(false);
  });

  it('fails open on malformed URLs', () => {
    const shield = new AdShieldService();
    expect(shield.isUrlBlocked('http://')).toBe(false);
    expect(shield.isUrlBlocked(':::')).toBe(false);
  });

  it('blocks nothing when disabled', () => {
    const shield = new AdShieldService();
    shield.setEnabled(false);
    expect(shield.isUrlBlocked('https://exoclick.com/ad')).toBe(false);
  });

  it('does not record stats from isUrlBlocked queries', () => {
    const shield = new AdShieldService();
    shield.isUrlBlocked('https://exoclick.com/ad');
    shield.isUrlBlocked('https://nhentai.net/api/v2/zones');
    expect(shield.getStats().blockedCount).toBe(0);
  });
});

// ── Listener decisions ────────────────────────────────────────────────────

describe('AdShieldService — request decisions', () => {
  it('registers exactly one listener per event, idempotently', () => {
    const shield = new AdShieldService({ loadEngine: () => new Promise(() => {}) });
    const sess = new FakeSession();
    shield.attachToSession(sess);
    shield.attachToSession(sess);
    shield.attachToSession(sess);

    // Electron replaces listeners rather than composing them — a second
    // registration would silently delete the first (the whole reason the
    // service runs one unified listener).
    expect(sess.registrationCounts).toEqual({ beforeRequest: 1, beforeSendHeaders: 1 });
  });

  it('cancels hard-rule requests and counts them', () => {
    const shield = new AdShieldService({ loadEngine: () => Promise.resolve(null) });
    const sess = new FakeSession();
    shield.attachToSession(sess);

    expect(sess.request('https://exoclick.com/ad.js').cancel).toBe(true);
    const stats = shield.getStats();
    expect(stats.blockedCount).toBe(1);
    expect(stats.recentBlockedDomains).toEqual(['exoclick.com']);
  });

  it('cancels engine matches and counts them too', () => {
    const engine = makeEngine((req) => req.url.includes('tracker'));
    const shield = new AdShieldService({ loadEngine: () => Promise.resolve(engine) });
    const sess = new FakeSession();
    shield.attachToSession(sess);

    // Engine loading is async — wait for it before asserting.
    return vi.waitFor(() => {
      expect(sess.request('https://cdn.test/tracker.js').cancel).toBe(true);
    }).then(() => {
      expect(shield.getStats().blockedCount).toBe(1);
    });
  });

  it('allows requests that match neither layer', () => {
    const engine = makeEngine(() => false);
    const shield = new AdShieldService({ loadEngine: () => Promise.resolve(engine) });
    const sess = new FakeSession();
    shield.attachToSession(sess);

    return vi.waitFor(() => {
      expect(sess.request('https://i.nhentai.net/image.jpg').cancel).toBe(false);
    });
  });

  it('lets nothing through hard rules when disabled', () => {
    const shield = new AdShieldService({ loadEngine: () => Promise.resolve(null) });
    const sess = new FakeSession();
    shield.attachToSession(sess);
    shield.setEnabled(false);

    expect(sess.request('https://exoclick.com/ad.js').cancel).toBe(false);
    expect(shield.getStats().blockedCount).toBe(0);
  });

  it('forwards the request shape the engine expects', () => {
    const seen: EngineRequest[] = [];
    const engine = makeEngine((req) => {
      seen.push(req);
      return false;
    });
    const shield = new AdShieldService({ loadEngine: () => Promise.resolve(engine) });
    const sess = new FakeSession();
    shield.attachToSession(sess);

    return vi
      .waitFor(() => {
        sess.request('https://cdn.test/x.js', {
          referrer: 'https://nhentai.net/g/1/',
          resourceType: 'script',
        });
        expect(seen).toHaveLength(1);
      })
      .then(() => {
        expect(seen[0]).toEqual({
          url: 'https://cdn.test/x.js',
          sourceUrl: 'https://nhentai.net/g/1/',
          type: 'script',
        });
      });
  });

  it('defaults the engine sourceUrl to empty when there is no referrer', () => {
    const seen: EngineRequest[] = [];
    const engine = makeEngine((req) => {
      seen.push(req);
      return false;
    });
    const shield = new AdShieldService({ loadEngine: () => Promise.resolve(engine) });
    const sess = new FakeSession();
    shield.attachToSession(sess);

    return vi
      .waitFor(() => {
        sess.request('https://cdn.test/x.js');
        expect(seen).toHaveLength(1);
      })
      .then(() => {
        expect(seen[0].sourceUrl).toBe('');
      });
  });

  it('fails open when the engine throws', () => {
    const engine: ListEngine = {
      match: () => {
        throw new Error('engine exploded');
      },
    };
    const shield = new AdShieldService({ loadEngine: () => Promise.resolve(engine) });
    const sess = new FakeSession();
    shield.attachToSession(sess);

    return vi.waitFor(() => {
      expect(sess.request('https://cdn.test/anything.js').cancel).toBe(false);
    });
  });

  it('keeps hard rules working when the engine never arrives', () => {
    const shield = new AdShieldService({ loadEngine: () => Promise.resolve(null) });
    const sess = new FakeSession();
    shield.attachToSession(sess);

    expect(sess.request('https://exoclick.com/ad.js').cancel).toBe(true);
  });

  it('survives a rejecting loader and keeps hard rules working', async () => {
    const shield = new AdShieldService({
      loadEngine: () => Promise.reject(new Error('offline')),
    });
    const sess = new FakeSession();
    shield.attachToSession(sess);

    // Give the rejection time to land in the service's catch.
    await new Promise((r) => setTimeout(r, 0));
    expect(sess.request('https://exoclick.com/ad.js').cancel).toBe(true);
    expect(shield.getStats().blockedCount).toBe(1);
  });
});

// ── Engine lifecycle ──────────────────────────────────────────────────────

describe('AdShieldService — engine lifecycle', () => {
  it('starts loading on attach and applies the engine when it resolves', async () => {
    const deferred = makeDeferredLoader();
    const shield = new AdShieldService({ loadEngine: deferred.loader });
    const sess = new FakeSession();
    shield.attachToSession(sess);

    // Before the engine lands: hard rules work, engine-only URLs pass.
    expect(sess.request('https://exoclick.com/ad.js').cancel).toBe(true);
    expect(sess.request('https://cdn.test/tracker.js').cancel).toBe(false);

    deferred.settle.resolve(makeEngine((req) => req.url.includes('tracker')));
    await vi.waitFor(() => {
      expect(sess.request('https://cdn.test/tracker.js').cancel).toBe(true);
    });
  });

  it('loads once across multiple sessions while a load is in flight', () => {
    const deferred = makeDeferredLoader();
    const shield = new AdShieldService({ loadEngine: deferred.loader });
    shield.attachToSession(new FakeSession());
    shield.attachToSession(new FakeSession());

    expect(deferred.calls).toBe(1);
  });

  it('retries the load on a later attach after it failed', async () => {
    const deferred = makeDeferredLoader();
    const shield = new AdShieldService({ loadEngine: deferred.loader });

    shield.attachToSession(new FakeSession());
    deferred.settle.resolve(null);
    await new Promise((r) => setTimeout(r, 0));

    shield.attachToSession(new FakeSession());
    expect(deferred.calls).toBe(2);
  });
});

// ── Stats and toggle ──────────────────────────────────────────────────────

describe('AdShieldService — stats and toggle', () => {
  // Recording only happens for requests the policy actually cancels, so these
  // tests must fire at hosts a rule really matches — arbitrary hosts are
  // allowed through and record nothing.

  it('tracks recent domains most-recent-first, deduplicated', () => {
    const shield = new AdShieldService({ loadEngine: () => Promise.resolve(null) });
    const sess = new FakeSession();
    shield.attachToSession(sess);

    sess.request('https://exoclick.com/ad');
    sess.request('https://popcash.net/ad');
    sess.request('https://exoclick.com/ad');

    expect(shield.getStats().recentBlockedDomains).toEqual(['exoclick.com', 'popcash.net']);
    expect(shield.getStats().blockedCount).toBe(3);
  });

  it("labels first-party zone blocks distinctly from the site's host", () => {
    const shield = new AdShieldService({ loadEngine: () => Promise.resolve(null) });
    const sess = new FakeSession();
    shield.attachToSession(sess);

    sess.request('https://nhentai.net/api/v2/zones');
    expect(shield.getStats().recentBlockedDomains).toEqual(['nhentai.net/api/v2/zones']);
  });

  it('caps the recent list at 12 entries', () => {
    const shield = new AdShieldService({ loadEngine: () => Promise.resolve(null) });
    const sess = new FakeSession();
    shield.attachToSession(sess);

    // Distinct blocked domains: subdomains of a rule-matched host.
    for (let i = 0; i < 15; i++) sess.request(`https://d${i}.exoclick.com/ad`);
    const { recentBlockedDomains, blockedCount } = shield.getStats();

    expect(blockedCount).toBe(15);
    expect(recentBlockedDomains).toHaveLength(12);
    expect(recentBlockedDomains[0]).toBe('d14.exoclick.com'); // newest first
  });

  it('counts blocks even when the URL is unparseable', () => {
    const engine = makeEngine(() => true);
    const shield = new AdShieldService({ loadEngine: () => Promise.resolve(engine) });
    const sess = new FakeSession();
    shield.attachToSession(sess);

    return vi
      .waitFor(() => {
        expect(sess.request('http://').cancel).toBe(true);
      })
      .then(() => {
        const stats = shield.getStats();
        expect(stats.blockedCount).toBe(1);
        expect(stats.recentBlockedDomains).toEqual([]);
      });
  });

  it('reports working only when enabled, attached, and the engine load has not failed', async () => {
    let failLoad = true;
    const shield = new AdShieldService({
      loadEngine: () => Promise.resolve(failLoad ? null : makeEngine(() => false)),
    });

    // Not attached to any session yet: not working.
    expect(shield.getStats().working).toBe(false);

    shield.attachToSession(new FakeSession());
    // Still loading: the hard rules are live, so this counts as working.
    expect(shield.getStats().working).toBe(true);

    // Load resolves null (offline lists): no longer working.
    await vi.waitFor(() => {
      expect(shield.getStats().working).toBe(false);
    });

    // Disabled is never working; re-enabling retries the load.
    shield.setEnabled(false);
    expect(shield.getStats().working).toBe(false);
    failLoad = false;
    shield.setEnabled(true);
    await vi.waitFor(() => {
      expect(shield.getStats().working).toBe(true);
    });
  });

  it('returns and emits fresh stats on toggle', () => {
    const updates: AdShieldStats[] = [];
    const shield = new AdShieldService({
      onUpdate: (s) => updates.push(s),
      loadEngine: () => Promise.resolve(null),
    });

    const returned = shield.setEnabled(false);

    expect(returned.enabled).toBe(false);
    expect(updates).toHaveLength(1);
    expect(updates[0].enabled).toBe(false);

    shield.setEnabled(true);
    expect(updates).toHaveLength(2);
    expect(updates[1].enabled).toBe(true);
  });

  it('emits stats on every block', () => {
    const updates: AdShieldStats[] = [];
    const shield = new AdShieldService({
      onUpdate: (s) => updates.push(s),
      loadEngine: () => Promise.resolve(null),
    });
    const sess = new FakeSession();
    shield.attachToSession(sess);

    sess.request('https://exoclick.com/ad');
    sess.request('https://popcash.net/ad');

    expect(updates).toHaveLength(2);
    expect(updates[1].blockedCount).toBe(2);
  });

  it('keeps counters across toggles', () => {
    const shield = new AdShieldService({ loadEngine: () => Promise.resolve(null) });
    const sess = new FakeSession();
    shield.attachToSession(sess);

    sess.request('https://exoclick.com/ad');
    shield.setEnabled(false);
    shield.setEnabled(true);

    expect(shield.getStats().blockedCount).toBe(1);
  });

  it('returns defensive copies of the domain list', () => {
    const shield = new AdShieldService({ loadEngine: () => Promise.resolve(null) });
    const sess = new FakeSession();
    shield.attachToSession(sess);
    sess.request('https://exoclick.com/ad');

    const first = shield.getStats().recentBlockedDomains;
    first.push('injected.test');
    expect(shield.getStats().recentBlockedDomains).toEqual(['exoclick.com']);
  });
});

// ── Referer hygiene ───────────────────────────────────────────────────────

describe('AdShieldService — Referer hygiene', () => {
  it('adds a site-root Referer to nhentai CDN requests that lack one', () => {
    const shield = new AdShieldService({ loadEngine: () => Promise.resolve(null) });
    const sess = new FakeSession();
    shield.attachToSession(sess);

    const headers = sess.sendHeaders('https://i.nhentai.net/1.jpg', {});
    expect(headers['Referer']).toBe('https://nhentai.net/');
  });

  it('preserves an existing Referer, whatever its casing', () => {
    const shield = new AdShieldService({ loadEngine: () => Promise.resolve(null) });
    const sess = new FakeSession();
    shield.attachToSession(sess);

    expect(
      sess.sendHeaders('https://i.nhentai.net/1.jpg', { Referer: 'https://nhentai.net/g/1/' })
    ).toEqual({ Referer: 'https://nhentai.net/g/1/' });

    expect(
      sess.sendHeaders('https://i.nhentai.net/1.jpg', { referer: 'https://other.test/page' })
    ).toEqual({ referer: 'https://other.test/page' });
  });

  it('passes other headers through unchanged', () => {
    const shield = new AdShieldService({ loadEngine: () => Promise.resolve(null) });
    const sess = new FakeSession();
    shield.attachToSession(sess);

    const headers = sess.sendHeaders('https://nhentai.net/api', {
      Accept: 'application/json',
    });
    expect(headers).toEqual({
      Accept: 'application/json',
      Referer: 'https://nhentai.net/',
    });
  });
});


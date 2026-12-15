import { afterEach, describe, expect, it } from 'vitest';
import {
  CloudflareChallengeError,
  NhentaiClient,
} from '../../../../src/main/services/nhentaiClient';
import { PersistentCache } from '../../../../src/main/services/apiCache';
import { makeFakeAuth, makeFetchStub, type FetchStub } from '../../../helpers/transport';
import { makeTempDirTracker } from '../../../helpers/tempDir';
import { makeSummary, makeDetail, makeTag } from '../../../helpers/fixtures';

const USER_AGENT = 'NH-Reader/test';

/** Mirrors the stub returns for the CDN endpoint unless a test overrides it. */
const DEFAULT_TEST_CDN = {
  image_servers: ['https://img-a.test', 'https://img-b.test'],
  thumb_servers: ['https://thumb-a.test'],
};

/**
 * Answer CDN discovery so it never consumes the response a test queued for
 * the endpoint under test. Needed whenever a client is built directly rather
 * than through `makeClient`.
 */
function primeCdn(fetchStub: FetchStub) {
  fetchStub.routeJson('/cdn', DEFAULT_TEST_CDN);
}

function makeClient(
  fetchStub: FetchStub,
  opts: { userId?: number | null; cache?: PersistentCache | null; primeCdn?: boolean } = {}
) {
  // Every catalog call resolves the CDN mirror list first. Route it so tests
  // only queue the response they are actually exercising.
  if (opts.primeCdn !== false) {
    primeCdn(fetchStub);
  }

  const auth = makeFakeAuth({
    userId: opts.userId ?? null,
    fetchImpl: fetchStub.fetch,
  });

  return {
    auth,
    client: new NhentaiClient(auth, {
      userAgent: USER_AGENT,
      cache: opts.cache ?? null,
    }),
  };
}

describe('NhentaiClient — request shape', () => {
  it('sends the expected headers on every request', async () => {
    const stub = makeFetchStub();
    stub.json([makeSummary()]);
    const { client } = makeClient(stub);

    await client.getPopular();

    const request = stub.requestFor('/galleries/popular');
    expect(request).toBeDefined();
    expect(request!.headers['user-agent']).toBe(USER_AGENT);
    expect(request!.headers['referer']).toBe('https://nhentai.net/');
    expect(request!.headers['accept']).toBe('application/json');
  });

  it('adds an Authorization header only when signed in', async () => {
    const signedIn = makeFetchStub();
    signedIn.json({ id: 1 });
    const authed = makeFakeAuth({ authorization: 'Bearer abc', fetchImpl: signedIn.fetch });
    await new NhentaiClient(authed, { userAgent: USER_AGENT }).getCurrentUser();
    expect(signedIn.requests[0].headers['authorization']).toBe('Bearer abc');

    const signedOut = makeFetchStub();
    signedOut.json({ id: 1 });
    await makeClient(signedOut).client.getCurrentUser();
    expect(signedOut.requests[0].headers['authorization']).toBeUndefined();
  });

  it('clamps page numbers to at least 1', async () => {
    const stub = makeFetchStub();
    stub.json({ result: [], num_pages: 1, per_page: 25 });
    await makeClient(stub).client.getLatest(0);

    expect(stub.requestFor('/galleries?')?.url).toContain('page=1');
  });
});

describe('NhentaiClient — Cloudflare challenges', () => {
  it('throws a distinct error when a challenge interstitial is served', async () => {
    const stub = makeFetchStub();
    stub.enqueue({ status: 403, headers: { 'cf-mitigated': 'challenge' }, text: '<html>' });
    const { client, auth } = makeClient(stub);

    await expect(client.getPopular()).rejects.toBeInstanceOf(CloudflareChallengeError);
    expect(auth.cloudflareCalls).toContain(true);
  });

  it('treats an HTML body on 503 as a challenge', async () => {
    const stub = makeFetchStub();
    stub.enqueue({ status: 503, headers: { 'content-type': 'text/html' }, text: '<html>' });
    const { client } = makeClient(stub);

    await expect(client.getPopular()).rejects.toBeInstanceOf(CloudflareChallengeError);
  });

  it('does not treat an ordinary 403 as a challenge', async () => {
    const stub = makeFetchStub();
    stub.enqueue({ status: 403, headers: { 'content-type': 'application/json' }, text: 'forbidden' });
    const { client } = makeClient(stub);

    await expect(client.getPopular()).rejects.toThrow('nhentai API 403');
  });

  it('clears the Cloudflare flag once a request succeeds', async () => {
    const stub = makeFetchStub();
    stub.json([]);
    const { client, auth } = makeClient(stub);

    await client.getPopular();

    expect(auth.cloudflareCalls).toContain(false);
  });
});

describe('NhentaiClient — rate limiting', () => {
  it('retries once on 429 and succeeds', async () => {
    const stub = makeFetchStub();
    stub.enqueue({ status: 429, headers: { 'retry-after': '1' }, text: 'slow down' });
    stub.json([]);
    const { client } = makeClient(stub);

    await client.getPopular();

    const attempts = stub.requestsMatching('/galleries/popular');
    expect(attempts).toHaveLength(2);
    expect(attempts[0].url).toBe(attempts[1].url);
  });

  it('does not retry indefinitely', async () => {
    const stub = makeFetchStub();
    stub.enqueue({ status: 429, headers: { 'retry-after': '1' }, text: '' });
    stub.enqueue({ status: 429, headers: { 'retry-after': '1' }, text: '' });
    const { client } = makeClient(stub);

    await expect(client.getPopular()).rejects.toThrow('nhentai API 429');
    expect(stub.requestsMatching('/galleries/popular')).toHaveLength(2);
  });
});

describe('NhentaiClient — caching', () => {
  const dirs = makeTempDirTracker('nh-client-');

  afterEach(() => {
    dirs.cleanupAll();
  });

  function newCache(maxEntries = 50) {
    return new PersistentCache(dirs.create().path, { maxEntries });
  }

  function cachedClient(
    fetchStub: FetchStub,
    opts: { userId?: number | null; maxEntries?: number; cache?: PersistentCache } = {}
  ) {
    const cache = opts.cache ?? newCache(opts.maxEntries);
    const built = makeClient(fetchStub, { userId: opts.userId, cache });
    return { ...built, cache };
  }

  it('serves a repeat call from cache without a second request', async () => {
    const stub = makeFetchStub();
    stub.json([makeSummary()]);
    const { client } = cachedClient(stub);

    await client.getPopular();
    await client.getPopular();

    expect(stub.requestsMatching('/galleries/popular')).toHaveLength(1);
  });

  it('de-duplicates concurrent identical calls into one request', async () => {
    const stub = makeFetchStub();
    stub.json([makeSummary()]);
    const { client } = cachedClient(stub);

    const [a, b] = await Promise.all([client.getPopular(), client.getPopular()]);

    expect(stub.requestsMatching('/galleries/popular')).toHaveLength(1);
    expect(a).toEqual(b);
  });

  it('scopes cached gallery detail to the signed-in user', async () => {
    // Both clients MUST share one cache — otherwise this test would pass
    // simply because the caches are separate, which is not what is under test.
    const stub = makeFetchStub();
    const cache = newCache();
    primeCdn(stub);

    stub.json(makeDetail({ id: 7 }));
    stub.json(makeDetail({ id: 7 }));

    const alice = makeFakeAuth({ userId: 1, fetchImpl: stub.fetch });
    const bob = makeFakeAuth({ userId: 2, fetchImpl: stub.fetch });
    const options = { userAgent: USER_AGENT, cache };

    await new NhentaiClient(alice, options).getGallery(7);
    await new NhentaiClient(bob, options).getGallery(7);

    // Different users must not share the entry, so this must be two requests.
    expect(stub.requestsMatching('/galleries/7')).toHaveLength(2);
  });

  it('serves the same user from cache on a repeat call', async () => {
    const stub = makeFetchStub();
    const cache = newCache();
    primeCdn(stub);

    stub.json(makeDetail({ id: 7 }));

    const alice = makeFakeAuth({ userId: 1, fetchImpl: stub.fetch });
    const options = { userAgent: USER_AGENT, cache };

    await new NhentaiClient(alice, options).getGallery(7);
    await new NhentaiClient(alice, options).getGallery(7);

    // Control for the scoping test above: the same user does hit the cache.
    expect(stub.requestsMatching('/galleries/7')).toHaveLength(1);
  });

  it('reports cache stats', async () => {
    const stub = makeFetchStub();
    stub.json([makeSummary()]);
    const { client, cache } = cachedClient(stub);

    await client.getPopular();

    expect(client.getCacheStats().entries).toBeGreaterThanOrEqual(1);
    expect(cache.stats().entries).toBeGreaterThanOrEqual(1);
  });

  it('clearCache empties the cache and in-flight set', async () => {
    const stub = makeFetchStub();
    stub.json([makeSummary()]);
    const { client } = cachedClient(stub);

    await client.getPopular();
    client.clearCache();

    expect(client.getCacheStats().entries).toBe(0);
  });
});

describe('NhentaiClient — CDN resolution', () => {
  it('falls back to the default mirrors when the CDN endpoint fails', async () => {
    const stub = makeFetchStub();
    stub.route('/cdn', { status: 500, text: 'boom' });
    const { client } = makeClient(stub, { primeCdn: false });

    const cdn = await client.getCdn();

    expect(cdn.image_servers.length).toBeGreaterThan(0);
  });

  it('ignores a CDN response with no image servers', async () => {
    const stub = makeFetchStub();
    stub.routeJson('/cdn', { image_servers: [], thumb_servers: [] });
    const { client } = makeClient(stub, { primeCdn: false });

    const cdn = await client.getCdn();

    expect(cdn.image_servers.length).toBeGreaterThan(0);
  });

  it('uses a well-formed CDN response once fetched', async () => {
    const stub = makeFetchStub();
    stub.routeJson('/cdn', { image_servers: ['https://custom.test'], thumb_servers: ['https://t.test'] });
    const { client } = makeClient(stub, { primeCdn: false });

    const cdn = await client.getCdn();

    expect(cdn.image_servers).toEqual(['https://custom.test']);
    // A second read must not refetch within the refresh window.
    await client.getCdn();
    expect(stub.requestsMatching('/cdn')).toHaveLength(1);
  });
});

describe('NhentaiClient — catalog responses', () => {
  it('enriches every summary with a resolved thumbnail URL', async () => {
    const stub = makeFetchStub();
    stub.json([makeSummary({ id: 5, thumbnail: '/t/5.jpg' })]);
    const { client } = makeClient(stub);

    const list = await client.getPopular();

    expect(list[0].thumbnailUrl).toMatch(/^https:\/\//);
  });

  it('treats an empty search query as a browse of the latest', async () => {
    const stub = makeFetchStub();
    stub.json({ result: [], num_pages: 1, per_page: 25 });
    const { client } = makeClient(stub);

    await client.search('   ');

    expect(stub.requestFor('/galleries?')?.url).toContain('/galleries?');
  });

  it('passes sort and page through for a real search', async () => {
    const stub = makeFetchStub();
    stub.json({ result: [], num_pages: 1, per_page: 25 });
    const { client } = makeClient(stub);

    await client.search('abc', 'popular-week', 3);

    const url = stub.requestFor('/search?')?.url ?? '';
    expect(url).toContain('/search?');
    expect(url).toContain('query=abc');
    expect(url).toContain('sort=popular-week');
    expect(url).toContain('page=3');
  });

  it('enriches gallery detail pages with image and thumbnail URLs', async () => {
    const stub = makeFetchStub();
    stub.json(makeDetail({ id: 9 }));
    const { client } = makeClient(stub);

    const detail = await client.getGallery(9);

    expect(detail.pages[0].imageUrl).toMatch(/^https:\/\//);
    expect(detail.pages[0].thumbUrl).toMatch(/^https:\/\//);
    expect(detail.coverUrl).toMatch(/^https:\/\//);
  });

  it('resolves a random gallery when only an id is returned', async () => {
    const stub = makeFetchStub();
    stub.json({ id: 33 });
    stub.json(makeDetail({ id: 33 }));
    const { client } = makeClient(stub);

    const detail = await client.getRandom();

    expect(detail.id).toBe(33);
    expect(stub.requestsMatching('/galleries/33')).toHaveLength(1);
  });

  it('uses a full random payload without a second request', async () => {
    const stub = makeFetchStub();
    stub.json(makeDetail({ id: 44 }));
    const { client } = makeClient(stub);

    const detail = await client.getRandom();

    expect(detail.id).toBe(44);
    // A full payload must not trigger a follow-up detail fetch.
    expect(stub.requestsMatching('/galleries/44')).toHaveLength(0);
  });
});

describe('NhentaiClient — tag queries', () => {
  it('clamps the autocomplete limit to a safe maximum', async () => {
    const stub = makeFetchStub();
    stub.json([]);
    const { client } = makeClient(stub);

    await client.autocompleteTags('x', null, 10_000);

    const body = JSON.parse(String(stub.requestFor('/tags/search')?.body));
    expect(body.limit).toBe(50);
  });

  it('raises a zero autocomplete limit to 1', async () => {
    const stub = makeFetchStub();
    stub.json([]);
    const { client } = makeClient(stub);

    await client.autocompleteTags('x', null, 0);

    expect(JSON.parse(String(stub.requestFor('/tags/search')?.body)).limit).toBe(1);
  });

  it('deduplicates and caps tag ids, and short-circuits an empty request', async () => {
    const stub = makeFetchStub();
    const { client } = makeClient(stub);

    const empty = await client.getTagsByIds([]);
    expect(empty).toEqual([]);
    expect(stub.requestsMatching('/tags/ids')).toHaveLength(0);

    stub.json([makeTag()]);
    await client.getTagsByIds([3, 3, 0, -1, 3, 4]);
    expect(stub.requestFor('/tags/ids')?.url).toContain('ids=3,4');
  });
});

describe('NhentaiClient — account operations', () => {
  it('invalidates cached favourites after toggling', async () => {
    const stub = makeFetchStub();
    stub.json({ result: [], num_pages: 1, per_page: 25 }); // favorites list
    stub.json({}); // toggle
    stub.json({ result: [], num_pages: 1, per_page: 25 }); // favorites list again

    const { client } = makeClient(stub, { userId: 5 });

    await client.getAccountFavorites(1);
    await client.toggleAccountFavorite(12, true);
    await client.getAccountFavorites(1);

    // The second list call must not have been served from cache.
    expect(stub.requestsMatching('/favorites')).toHaveLength(2);
  });

  it('returns an empty blacklist when the fetch fails', async () => {
    const stub = makeFetchStub();
    stub.enqueue({ status: 500, text: 'boom' });
    const { client, auth } = makeClient(stub);

    const ids = await client.getAccountBlacklistIds();

    expect(ids).toEqual([]);
    expect(auth.accountBlacklist).toBeNull();
  });

  it('forwards a fetched blacklist to the auth provider', async () => {
    const stub = makeFetchStub();
    stub.json({ ids: [1, 2, 3] });
    const { client, auth } = makeClient(stub);

    await client.getAccountBlacklistIds();

    expect(auth.accountBlacklist).toEqual([1, 2, 3]);
  });
});

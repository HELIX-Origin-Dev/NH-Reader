/**
 * Stub transports for testing HTTP-backed services without a network.
 *
 * These replace the two seams a request goes through — the auth provider and
 * `fetch` — so suites can assert on the request that *would* have been made
 * and control the response precisely. No mocking library needed: the contract
 * under test is small and explicit.
 *
 * Reusable across suites so a new HTTP test never re-implements stub wiring.
 */
import type { AuthProvider } from '../../src/main/services/nhentaiClient';

// ── Auth ──────────────────────────────────────────────────────────────────

export interface FakeAuth extends AuthProvider {
  /** Calls recorded by `setCloudflareRequired`. */
  cloudflareCalls: boolean[];
  /** Most recent value passed to `setAccountBlacklistIds`. */
  accountBlacklist: number[] | null;
}

export interface FakeAuthOptions {
  userId?: number | null;
  authorization?: string | null;
  /** Supply a custom fetch; defaults to a stub that fails loudly. */
  fetchImpl?: typeof fetch;
}

export function makeFakeAuth(options: FakeAuthOptions = {}): FakeAuth {
  const { userId = null, authorization = null, fetchImpl } = options;

  return {
    cloudflareCalls: [],
    accountBlacklist: null,

    getState: () => ({ user: userId === null ? null : { id: userId } }),

    getSession: () => ({
      fetch: fetchImpl ?? (async () => {
        throw new Error('makeFakeAuth: no fetchImpl supplied to this stub');
      }) as unknown as typeof fetch,
    }),

    getAuthorizationHeader: () => authorization,

    setCloudflareRequired(required) {
      this.cloudflareCalls.push(required);
    },

    setAccountBlacklistIds(ids) {
      this.accountBlacklist = ids;
    },
  };
}

// ── Fetch ─────────────────────────────────────────────────────────────────

export interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

export interface FetchStub {
  fetch: typeof fetch;
  /** Every request the code under test made, in order. */
  requests: RecordedRequest[];
  /** Requests whose URL contains this substring. */
  requestsMatching: (substring: string) => RecordedRequest[];
  /** The first request whose URL contains this substring, or undefined. */
  requestFor: (substring: string) => RecordedRequest | undefined;
  /**
   * Answer any request whose URL contains this substring.
   *
   * Routing exists because services commonly make incidental requests first
   * (the CDN mirror list, for example). Without it a bare FIFO queue is
   * drained by the incidental call and the endpoint under test never gets an
   * answer. Routes win over the queue; the first matching route is used.
   */
  route: (substring: string, response: FakeResponse) => void;
  /** Like `route`, but answers with a 200 JSON body. */
  routeJson: (substring: string, body: unknown, init?: Partial<FakeResponse>) => void;
  /** Queue the next unrouted response; FIFO. */
  enqueue: (response: FakeResponse) => void;
  /** Convenience: queue a 200 JSON response. */
  json: (body: unknown, init?: Partial<FakeResponse>) => void;
}

export interface FakeResponse {
  status?: number;
  headers?: Record<string, string>;
  body?: unknown;
  /** Raw text; used instead of JSON-encoding `body` when set. */
  text?: string;
}

/** Build a minimal `Response`-alike — only what `requestJson` actually reads. */
function buildResponse(spec: FakeResponse): Response {
  const status = spec.status ?? 200;
  const headers = new Headers({ 'content-type': 'application/json', ...spec.headers });
  const text = spec.text ?? (spec.body === undefined ? '' : JSON.stringify(spec.body));

  return {
    status,
    ok: status >= 200 && status < 300,
    statusText: String(status),
    headers,
    text: async () => text,
    json: async () => JSON.parse(text),
  } as unknown as Response;
}

export function makeFetchStub(): FetchStub {
  const requests: RecordedRequest[] = [];
  const queue: FakeResponse[] = [];
  const routes: Array<{ substring: string; response: FakeResponse }> = [];

  const fetchImpl: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers: Record<string, string> = {};
    const raw = init?.headers as Record<string, string> | undefined;
    if (raw) for (const [k, v] of Object.entries(raw)) headers[k.toLowerCase()] = v;

    requests.push({
      url,
      method: init?.method ?? 'GET',
      headers,
      body: init?.body,
    });

    // A registered route wins over the FIFO queue, so incidental requests
    // (CDN discovery, auth probes) never consume the response a test queued
    // for the endpoint it is actually exercising.
    const routed = routes.find((r) => url.includes(r.substring));
    const next = routed ? routed.response : queue.shift();

    if (!next) {
      throw new Error(`makeFetchStub: no queued response for ${url}`);
    }
    return buildResponse(next);
  }) as unknown as typeof fetch;

  return {
    fetch: fetchImpl,
    requests,
    requestsMatching: (substring) => requests.filter((r) => r.url.includes(substring)),
    requestFor: (substring) => requests.find((r) => r.url.includes(substring)),
    route: (substring, response) => {
      routes.push({ substring, response });
    },
    routeJson: (substring, body, init) => {
      routes.push({ substring, response: { ...init, body } });
    },
    enqueue: (response) => queue.push(response),
    json: (body, init) => queue.push({ ...init, body }),
  };
}

/** A stub that always answers with one fixed response. */
export function makeFixedFetch(response: FakeResponse): FetchStub {
  const stub = makeFetchStub();
  const original = stub.fetch;
  stub.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    stub.enqueue(response);
    return original(input, init);
  }) as unknown as typeof fetch;
  return stub;
}

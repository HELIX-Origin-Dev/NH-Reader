/**
 * Fake `SessionLike` webRequest plumbing — for testing request-policy code
 * (AdShield and anything else that attaches listeners to an Electron session)
 * without Electron.
 *
 * Mirrors the two behaviours of the real API that matter to tests:
 *  - listeners are registered per event and *replace* earlier ones (Electron
 *    semantics — which is why services must attach exactly one);
 *  - callbacks are invoked synchronously with a decision object.
 */
import type {
  BeforeRequestDetails,
  BeforeSendHeadersDetails,
  SessionLike,
} from '../../src/main/services/adblocker';

type BeforeRequestListener = (
  details: BeforeRequestDetails,
  callback: (result: { cancel: boolean }) => void
) => void;

type BeforeSendHeadersListener = (
  details: BeforeSendHeadersDetails,
  callback: (result: { requestHeaders: Record<string, string> }) => void
) => void;

export class FakeSession implements SessionLike {
  readonly beforeRequestFilters: Array<{ urls: string[] }> = [];
  readonly beforeSendHeadersFilters: Array<{ urls: string[] }> = [];
  beforeRequestListener: BeforeRequestListener | null = null;
  beforeSendHeadersListener: BeforeSendHeadersListener | null = null;

  readonly webRequest: SessionLike['webRequest'] = {
    onBeforeRequest: (filter, listener) => {
      this.beforeRequestFilters.push(filter);
      this.beforeRequestListener = listener;
    },
    onBeforeSendHeaders: (filter, listener) => {
      this.beforeSendHeadersFilters.push(filter);
      this.beforeSendHeadersListener = listener;
    },
  };

  /** How many times each event has been registered — services must add 1. */
  get registrationCounts(): { beforeRequest: number; beforeSendHeaders: number } {
    return {
      beforeRequest: this.beforeRequestFilters.length,
      beforeSendHeaders: this.beforeSendHeadersFilters.length,
    };
  }

  /** Fire the request policy and return its decision. */
  request(
    url: string,
    options: { referrer?: string; resourceType?: string } = {}
  ): { cancel: boolean } {
    const listener = this.beforeRequestListener;
    if (!listener) throw new Error('no onBeforeRequest listener registered');

    const decisions: Array<{ cancel: boolean }> = [];
    const details: BeforeRequestDetails = {
      url,
      referrer: options.referrer,
      resourceType: options.resourceType ?? 'image',
    };
    listener(details, (result) => decisions.push(result));

    if (decisions.length !== 1) {
      throw new Error(`listener called back ${decisions.length} times (expected exactly 1)`);
    }
    return decisions[0];
  }

  /** Fire the header policy and return the resulting headers. */
  sendHeaders(url: string, headers: Record<string, string>): Record<string, string> {
    const listener = this.beforeSendHeadersListener;
    if (!listener) throw new Error('no onBeforeSendHeaders listener registered');

    const results: Array<{ requestHeaders: Record<string, string> }> = [];
    const details: BeforeSendHeadersDetails = { url, requestHeaders: { ...headers } };
    listener(details, (result) => results.push(result));

    if (results.length !== 1) {
      throw new Error(`listener called back ${results.length} times (expected exactly 1)`);
    }
    return results[0].requestHeaders;
  }
}

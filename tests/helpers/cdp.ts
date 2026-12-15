/**
 * Minimal Chrome DevTools Protocol client for the CDP smoke lane
 * (`tests/cdp/`, launched by `scripts/test/cdp.mjs`).
 *
 * The lane drives the *real* Electron renderer (Vite dev server on
 * localhost:5174) over the debugging websocket — the same way the manual
 * checks were run during development, now permanently in-repo. The
 * launcher owns the app lifecycle (isolated `--user-data-dir` profile,
 * debug port from `NH_CDP_PORT`); tests just connect and assert on live
 * DOM/settings state.
 */

interface CdpTarget {
  type?: string;
  url?: string;
  webSocketDebuggerUrl?: string;
}

type EvalResult<T> = { value?: T };

interface CdpResponse {
  id?: number;
  result?: {
    result?: EvalResult<unknown> & { description?: string };
    exceptionDetails?: { text?: string; exception?: { description?: string } };
  };
}

export class CdpSession {
  private ws: WebSocket;
  private seq = 0;
  private readonly pending = new Map<number, (msg: CdpResponse) => void>();
  /** Recent page errors (console errors + uncaught exceptions), for diagnostics. */
  readonly pageErrors: string[] = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener('message', (event: MessageEvent) => {
      const msg = JSON.parse(String(event.data)) as CdpResponse & {
        method?: string;
        params?: {
          type?: string;
          args?: Array<{ value?: unknown; description?: string }>;
          exceptionDetails?: { exception?: { description?: string }; text?: string };
        };
      };
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        this.pending.get(msg.id)?.(msg);
        this.pending.delete(msg.id);
        return;
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const desc = msg.params?.exceptionDetails?.exception?.description ?? msg.params?.exceptionDetails?.text ?? 'exception';
        this.pageErrors.push(`exception: ${String(desc).slice(0, 500)}`);
      } else if (msg.method === 'Runtime.consoleAPICalled' && (msg.params?.type === 'error' || msg.params?.type === 'warning')) {
        const text = (msg.params.args ?? []).map((a) => String(a.value ?? a.description ?? '')).join(' ');
        this.pageErrors.push(`console.${msg.params.type}: ${text.slice(0, 500)}`);
      }
      if (this.pageErrors.length > 20) this.pageErrors.splice(0, this.pageErrors.length - 20);
    });
  }

  /** Poll `/json/list` until the renderer page target appears, then connect. */
  static async connect(port = 9222, timeoutMs = 60_000): Promise<CdpSession> {
    const deadline = Date.now() + timeoutMs;
    let lastError: unknown = null;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`);
        const targets = (await res.json()) as CdpTarget[];
        // The app page (dev server in dev mode, app.asar in packaged mode),
        // not the (also type=page) DevTools frontend target.
        const page = targets.find(
          (t) => t.type === 'page' && t.url && !t.url.startsWith('devtools://')
        );
        if (page?.webSocketDebuggerUrl) {
          const ws = new WebSocket(page.webSocketDebuggerUrl);
          await new Promise<void>((resolve, reject) => {
            ws.addEventListener('open', () => resolve(), { once: true });
            ws.addEventListener('error', (err) => reject(err), { once: true });
          });
          const session = new CdpSession(ws);
          await session.send('Runtime.enable');
          return session;
        }
      } catch (err) {
        lastError = err;
      }
      await sleep(500);
    }
    throw new Error(`CDP: no renderer page target on port ${port} within ${timeoutMs}ms (${String(lastError)})`);
  }

  close(): void {
    this.ws.close();
  }

  /** Reload the renderer page (same process/data root; shell state resets). */
  async reloadPage(): Promise<void> {
    await this.send('Page.reload', {});
  }

  private send(method: string, params: Record<string, unknown> = {}): Promise<CdpResponse> {
    const id = ++this.seq;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve) => this.pending.set(id, resolve));
  }

  /** Evaluate an expression in the renderer; throws with the page-side error. */
  async evaluate<T>(expression: string): Promise<T> {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    const details = res.result?.exceptionDetails;
    if (details) {
      const description = details.exception?.description ?? details.text ?? 'unknown page exception';
      throw new Error(`CDP evaluate failed: ${description}\nExpression: ${expression.slice(0, 200)}`);
    }
    return res.result?.result?.value as T;
  }

  /** Poll an expression until it returns truthy (or the timeout elapses). */
  async waitFor(expression: string, timeoutMs = 20_000, intervalMs = 300): Promise<unknown> {
    const deadline = Date.now() + timeoutMs;
    let last: unknown;
    while (Date.now() < deadline) {
      last = await this.evaluate(expression);
      if (last) return last;
      await sleep(intervalMs);
    }
    const errors = this.pageErrors.length ? `\nPage errors:\n${this.pageErrors.join('\n')}` : '';
    throw new Error(
      `CDP waitFor timed out after ${timeoutMs}ms: ${expression.slice(0, 200)} (last: ${String(last)})${errors}`
    );
  }

  /** Wait until the preload bridge is exposed on `window.desktop`. */
  async waitForBridge(timeoutMs = 30_000): Promise<void> {
    await this.waitFor('Boolean(window.desktop)', timeoutMs);
  }

  /** Click the element carrying `data-testid="<testid>"`. */
  async clickTestId(testid: string): Promise<void> {
    const clicked = await this.evaluate<boolean>(
      `(() => {
        const el = document.querySelector('[data-testid="${testid}"]');
        if (!el) return false;
        el.click();
        return true;
      })()`
    );
    if (!clicked) throw new Error(`CDP: no element with data-testid=${JSON.stringify(testid)}`);
  }

  /** Click the first button whose trimmed text matches exactly. */
  async clickButton(text: string): Promise<void> {
    const clicked = await this.evaluate<boolean>(
      `(() => {
        const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(text)});
        if (!b) return false;
        b.click();
        return true;
      })()`
    );
    if (!clicked) throw new Error(`CDP: no button with text ${JSON.stringify(text)}`);
  }

  /** Set a controlled <select> value the React way (native setter + change). */
  async setSelectValue(selector: string, value: string): Promise<void> {
    const ok = await this.evaluate<boolean>(
      `(() => {
        const sel = document.querySelector(${JSON.stringify(selector)});
        if (!sel) return false;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
        setter?.call(sel, ${JSON.stringify(value)});
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`
    );
    if (!ok) throw new Error(`CDP: no select matching ${selector}`);
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Log in with the developer's nhentai API key from the environment
 * (`NH_API_KEY`, sourced by the launcher from the org-root `auth.env` —
 * local-only, never committed). Returns false when no key is configured
 * so suites can skip. The key itself is never logged: failures surface
 * as a generic message with the secret scrubbed out.
 */
export async function loginWithEnvKey(cdp: CdpSession): Promise<boolean> {
  const key = process.env.NH_API_KEY;
  if (!key) return false;
  try {
    await cdp.evaluate(`window.desktop.auth.loginWithApiKey(${JSON.stringify(key)})`);
  } catch {
    throw new Error('authenticated CDP setup: env-key login failed (see app auth state)');
  }
  return true;
}

/** CDP port assigned by the launcher script (`scripts/test/cdp.mjs`). */
export function cdpPort(): number {
  return Number(process.env.NH_CDP_PORT ?? '9222');
}

/**
 * Resolved lane configuration, passed in by the launcher from
 * `tests/test.ini` defaults overridden by CLI flags — tests read values
 * from here instead of hardcoding ports, gallery ids or timeouts.
 */
export function testConfig(): { gallery: string; timeoutMs: number } {
  return {
    gallery: process.env.NH_TEST_GALLERY ?? 'popular-first',
    timeoutMs: Number(process.env.NH_TEST_TIMEOUT_MS ?? '30000'),
  };
}

/**
 * The gallery id CDP tests should open: the configured numeric id, or
 * the live popular feed's first entry when configured as
 * `popular-first` (the default) — tests never hardcode a gallery.
 */
export async function resolveGalleryId(cdp: CdpSession): Promise<number> {
  const configured = testConfig().gallery;
  if (/^\d+$/.test(configured)) return Number(configured);
  return cdp.evaluate<number>(`window.desktop.api.getPopular().then((p) => p[0].id)`);
}

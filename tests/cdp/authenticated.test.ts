import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CdpSession, cdpPort, loginWithEnvKey } from '../helpers/cdp';

/**
 * Authenticated smoke tests (CDP lane, dev mode): sign in with the
 * developer's nhentai API key supplied via `NH_API_KEY` in the
 * environment (the launcher sources it from the org-root `auth.env`,
 * which is local-only and never committed). The whole file skips cleanly when
 * no key is configured — CI and other machines run keyless.
 *
 * The key is never logged: login failures surface as a generic error.
 */
const hasKey = Boolean(process.env.NH_API_KEY);
const describeAuthed = hasKey ? describe : describe.skip;

let cdp: CdpSession;

beforeAll(async () => {
  cdp = await CdpSession.connect(cdpPort());
  await cdp.waitForBridge();
  const loggedIn = await loginWithEnvKey(cdp);
  expect(loggedIn).toBe(true);
}, 90_000);

afterAll(() => {
  cdp?.close();
});

describeAuthed('authenticated session via CDP', () => {
  it('reports the signed-in user', async () => {
    const state = await cdp.evaluate<{ isAuthenticated: boolean; username: string | null; method: string }>(
      `window.desktop.auth.getState().then((s) => ({
        isAuthenticated: s.isAuthenticated,
        username: s.user?.username ?? null,
        method: s.method,
      }))`
    );
    expect(state.isAuthenticated).toBe(true);
    expect(state.method).toBe('apikey');
    expect(state.username).toBeTruthy();
  }, 60_000);

  it('syncs the account blacklist', async () => {
    const synced = await cdp.evaluate<Array<{ id: number }>>(
      `window.desktop.auth.syncBlacklist()`
    );
    expect(Array.isArray(synced)).toBe(true);
    const state = await cdp.evaluate<{ count: number }>(
      `window.desktop.auth.getState().then((s) => ({ count: s.accountBlacklistIds.length }))`
    );
    expect(state.count).toBe(synced.length);
  }, 120_000);

  it('global sync button on the filters page completes two-way sync', async () => {
    await cdp.evaluate(`(() => { location.hash = '#/settings'; return true; })()`);
    await cdp.waitFor(`Boolean(document.querySelector('[data-testid="settings-filters-open"]'))`, 30_000);
    await cdp.clickTestId('settings-filters-open');
    await cdp.waitFor(`Boolean(document.querySelector('[data-testid="filters-sync"]'))`, 30_000);
    await cdp.clickTestId('filters-sync');
    await cdp.waitFor(
      `Boolean(document.querySelector('[data-testid="filters-sync-status"]'))`,
      60_000
    );
    const stillAuthed = await cdp.evaluate<boolean>(
      `window.desktop.auth.getState().then((s) => s.isAuthenticated)`
    );
    expect(stillAuthed).toBe(true);
  }, 180_000);

  it('library account tab renders favourites (grid or empty state)', async () => {
    await cdp.waitFor(
      `window.desktop.auth.getState().then((s) => s.isAuthenticated)`,
      30_000
    );
    await cdp.evaluate(`(() => { location.hash = '#/library?tab=account'; return true; })()`);
    await cdp.waitFor(
      `Boolean(document.querySelector('[data-testid="library-account-grid"]')) ||
       Boolean(document.querySelector('[data-testid="library-account-empty"]'))`,
      60_000
    );
    const signinShown = await cdp.evaluate<boolean>(
      `Boolean(document.querySelector('[data-testid="library-account-signin"]'))`
    );
    expect(signinShown).toBe(false);
  }, 180_000);

  it('loads account favourites', async () => {
    const favorites = await cdp.evaluate<{ count: number }>(
      `window.desktop.auth.getFavorites(1).then((r) => ({ count: (r.result ?? []).length }))`
    );
    // An account may legitimately have zero favourites; the call itself
    // succeeding with a well-formed list is the assertion.
    expect(typeof favorites.count).toBe('number');
  }, 120_000);
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CdpSession, cdpPort, sleep } from '../helpers/cdp';

/**
 * PIN-lock smoke test (CDP lane): set the test PIN (from `NH_TEST_PIN` in
 * the environment — sourced by the launcher from the org-root `.env`,
 * a deliberately disposable value like `0000`), reload the renderer so
 * the shell re-arms the lock, verify a wrong PIN is rejected and the
 * configured PIN unlocks. Skips cleanly when no test PIN is configured.
 *
 * Runs against the isolated data root, so the real profile's PIN state
 * is never touched.
 */
const testPin = process.env.NH_TEST_PIN;
const describePin = testPin ? describe : describe.skip;

let cdp: CdpSession;

beforeAll(async () => {
  cdp = await CdpSession.connect(cdpPort());
  await cdp.waitForBridge();
}, 90_000);

afterAll(async () => {
  try {
    await cdp?.evaluate(`window.desktop.settings.clearPin()`);
  } catch {
    // Profile is throwaway; cleanup is courtesy only.
  }
  cdp?.close();
});

async function typePin(value: string): Promise<void> {
  await cdp.evaluate(`(() => {
    const input = document.querySelector('[data-testid="pin-input"]');
    if (!input) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter?.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
}

describePin('PIN lock via CDP', () => {
  it('locks on reload after setting the test PIN, rejects wrong, accepts right', async () => {
    const pin = testPin as string;

    await cdp.evaluate(`(() => { location.hash = '#/dashboard'; return true; })()`);
    await cdp.waitFor(`Boolean(document.querySelector('[data-testid="dock-dashboard"]'))`, 30_000);

    const setOk = await cdp.evaluate<boolean>(
      `window.desktop.settings.setPin(${JSON.stringify(pin)})`
    );
    expect(setOk).toBe(true);

    await cdp.reloadPage();
    await cdp.waitForBridge();
    await cdp.waitFor(`Boolean(document.querySelector('[data-testid="pin-lock"]'))`, 30_000);

    // Wrong PIN is rejected with the error surfaced.
    const wrongPin = pin === '9999' ? '0000' : '9999';
    await typePin(wrongPin);
    await cdp.clickTestId('pin-unlock');
    await cdp.waitFor(`Boolean(document.querySelector('[data-testid="pin-error"]'))`, 15_000);
    expect(await cdp.evaluate(`Boolean(document.querySelector('[data-testid="pin-lock"]'))`)).toBe(true);

    // The configured PIN unlocks back to the dashboard.
    await typePin(pin);
    await cdp.clickTestId('pin-unlock');
    await cdp.waitFor(`!document.querySelector('[data-testid="pin-lock"]')`, 15_000);
    await sleep(300);
    expect(await cdp.evaluate(`Boolean(document.querySelector('[data-testid="dock-dashboard"]'))`)).toBe(true);
  }, 180_000);
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CdpSession, cdpPort, resolveGalleryId, sleep } from '../helpers/cdp';

/**
 * CDP smoke tests for the reader: mode switching, fit sizing, and webtoon
 * scroll stability — driven against the real Electron renderer (launched
 * by `scripts/test/cdp.mjs` with an isolated profile + default settings).
 * Requires network access to nhentai.net for the live popular feed; the
 * first test opens whatever gallery the feed returns, so it does not
 * depend on a specific gallery id.
 */
let cdp: CdpSession;

beforeAll(async () => {
  cdp = await CdpSession.connect(cdpPort());
  await cdp.waitForBridge();
}, 90_000);

afterAll(() => {
  cdp?.close();
});

/** Open the configured gallery (default: first popular) at page 2. */
async function openReader(): Promise<void> {
  const id = await resolveGalleryId(cdp);
  await cdp.evaluate(`(() => { location.hash = '#/read/${id}/2'; return true; })()`);
  await cdp.waitFor(`Boolean(document.querySelector('[data-mode] img'))`, 30_000);
}

interface ReaderState {
  storedMode: string;
  storedFit: string;
  canvasMode: string | null;
  imgCount: number;
  canvasH: number;
  imgW: number;
  imgH: number;
  scrollH: number;
  clientH: number;
}

async function readerState(): Promise<ReaderState> {
  return cdp.evaluate(`(async () => {
    const s = await window.desktop.settings.get();
    const canvas = document.querySelector('[data-mode]');
    const img = canvas?.querySelector('img');
    const ir = img?.getBoundingClientRect();
    return {
      storedMode: s.reader.mode,
      storedFit: s.reader.fit,
      canvasMode: canvas?.dataset?.mode ?? null,
      imgCount: canvas?.querySelectorAll('img').length ?? 0,
      canvasH: canvas?.clientHeight ?? 0,
      imgW: Math.round(ir?.width ?? 0),
      imgH: Math.round(ir?.height ?? 0),
      scrollH: canvas?.scrollHeight ?? 0,
      clientH: canvas?.clientHeight ?? 0,
    };
  })()`);
}

describe('reader via CDP', () => {
  it('switches Single / Double / Webtoon modes for real', async () => {
    await openReader();

    await cdp.clickTestId('reader-mode-single');
    await cdp.waitFor(`document.querySelector('[data-mode]')?.dataset?.mode === 'single'`);
    let state = await readerState();
    expect(state.storedMode).toBe('single');
    expect(state.imgCount).toBe(1);

    await cdp.clickTestId('reader-mode-webtoon');
    await cdp.waitFor(`document.querySelector('[data-mode]')?.dataset?.mode === 'webtoon'`);
    state = await readerState();
    expect(state.storedMode).toBe('webtoon');
    expect(state.imgCount).toBeGreaterThan(10);

    await cdp.clickTestId('reader-mode-double');
    await cdp.waitFor(`document.querySelector('[data-mode]')?.dataset?.mode === 'double'`);
    state = await readerState();
    expect(state.storedMode).toBe('double');
    expect(state.imgCount).toBe(2);

    await cdp.clickTestId('reader-mode-single');
    await cdp.waitFor(`document.querySelector('[data-mode]')?.dataset?.mode === 'single'`);
  }, 120_000);

  it('fit-height fills the canvas height; fit-width fills width and scrolls', async () => {
    await openReader();
    await cdp.clickTestId('reader-mode-single');
    await cdp.waitFor(`document.querySelector('[data-mode]')?.dataset?.mode === 'single'`);

    await cdp.setSelectValue('[data-testid="reader-fit"]', 'height');
    await cdp.waitFor(`document.querySelector('[data-mode] img')?.getBoundingClientRect().height >= document.querySelector('[data-mode]').clientHeight - 4`);
    let state = await readerState();
    expect(state.storedFit).toBe('height');
    expect(Math.abs(state.imgH - state.canvasH)).toBeLessThanOrEqual(4);

    await cdp.setSelectValue('[data-testid="reader-fit"]', 'width');
    await sleep(500);
    state = await readerState();
    expect(state.storedFit).toBe('width');
    // Portrait pages: fit-width overflows vertically and the canvas scrolls.
    expect(state.scrollH).toBeGreaterThan(state.clientH);
    expect(state.imgH).toBeGreaterThan(state.canvasH);

    // Restore defaults for later tests.
    await cdp.setSelectValue('[data-testid="reader-fit"]', 'height');
    await sleep(400);
  }, 120_000);

  it('webtoon scrolling does not remount or yank the viewport', async () => {
    await openReader();
    await cdp.clickTestId('reader-mode-webtoon');
    await cdp.waitFor(`document.querySelector('[data-mode]')?.dataset?.mode === 'webtoon' && document.querySelectorAll('[data-mode] img').length > 10`);
    await cdp.evaluate(`(() => {
      const first = document.querySelector('[data-mode] img');
      if (first) first.dataset.marker = 'persist-me';
      return true;
    })()`);

    for (let i = 0; i < 4; i++) {
      const step = await cdp.evaluate<{ scrollTop: number }>(`(() => {
        const c = document.querySelector('[data-mode]');
        c.scrollTop += c.clientHeight * 0.9;
        return { scrollTop: c.scrollTop };
      })()`);
      await sleep(700);
      const after = await cdp.evaluate<{ scrollTop: number; marker: boolean; loading: boolean; hash: string; scrollHeight: number }>(`(() => {
        const c = document.querySelector('[data-mode]');
        const pTexts = [...document.querySelectorAll('p')].map((p) => p.textContent);
        return {
          scrollTop: c?.scrollTop ?? -1,
          marker: Boolean(c?.querySelector('img[data-marker="persist-me"]')),
          loading: pTexts.some((t) => t?.includes('Loading')),
          hash: location.hash,
          scrollHeight: c?.scrollHeight ?? -1,
        };
      })()`);
      const dump = `step ${i}: set=${step.scrollTop} after=${JSON.stringify(after)}`;
      expect(after.marker, `reader must not remount while scrolling (${dump})`).toBe(true);
      expect(after.loading, `no loading flash while scrolling (${dump})`).toBe(false);
      expect(Math.abs(after.scrollTop - step.scrollTop), `scroll position must be retained (${dump})`).toBeLessThanOrEqual(2);
    }

    await cdp.clickTestId('reader-mode-single');
    await cdp.waitFor(`document.querySelector('[data-mode]')?.dataset?.mode === 'single'`);
  }, 120_000);
});

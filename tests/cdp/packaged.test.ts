import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CdpSession, cdpPort, sleep } from '../helpers/cdp';

/**
 * Packaged-app smoke lane (`--lane=cdp --packaged`): drives the real
 * packaged binary (asar + renamed Electron) instead of the dev server.
 * This is the only lane that proves the shipped artifact loads its
 * renderer from `app.asar`, that main/preload wiring survives packaging,
 * and that CPU-heavy work (CBZ packing on the worker thread) functions
 * from inside the archive. Launched by `scripts/test/cdp.mjs --packaged`
 * with an isolated `--user-data-dir` profile.
 */
let cdp: CdpSession;

/** Packaged-binary assertions only make sense against the packaged app. */
const describePackaged = process.env.NH_PACKAGED === '1' ? describe : describe.skip;

beforeAll(async () => {
  cdp = await CdpSession.connect(cdpPort());
}, 90_000);

afterAll(() => {
  cdp?.close();
});

interface PageDiagnostics {
  href: string;
  title: string;
  readyState: string;
  rootChildren: number;
  bridge: boolean;
  scripts: string[];
}

async function pageDiagnostics(): Promise<PageDiagnostics> {
  return cdp.evaluate(`(() => ({
    href: location.href,
    title: document.title,
    readyState: document.readyState,
    rootChildren: document.getElementById('root')?.childElementCount ?? -1,
    bridge: Boolean(window.desktop),
    scripts: [...document.querySelectorAll('script')].map((s) => s.src.split('/').pop() ?? s.src),
  }))()`);
}

describePackaged('packaged app via CDP', () => {
  it('loads the renderer from app.asar and renders the dashboard', async () => {
    await cdp.evaluate(`(() => { location.hash = '#/dashboard'; return true; })()`);
    const rendered = await cdp
      .waitFor(`document.getElementById('root')?.childElementCount > 0`, 20_000)
      .catch(async () => {
        const diag = await pageDiagnostics();
        throw new Error(
          `packaged renderer never mounted. Page state: ${JSON.stringify(diag, null, 2)}`
        );
      });
    expect(rendered).toBeTruthy();

    await cdp.waitForBridge();
    await cdp.waitFor(`document.querySelectorAll('nav button').length >= 5`, 20_000);
    const state = await pageDiagnostics();
    expect(state.href).toContain('app.asar');
    expect(state.bridge).toBe(true);
  }, 120_000);

  it('serves live catalog data through the packaged bridge', async () => {
    const popular = await cdp.evaluate<Array<{ id: number }>>(
      `window.desktop.api.getPopular()`
    );
    expect(popular.length).toBeGreaterThan(0);
    expect(typeof popular[0].id).toBe('number');
  }, 120_000);

  it('downloads a CBZ on the worker thread and reads it back offline', async () => {
    const galleryId = await cdp.evaluate<number>(`(async () => {
      const pop = await window.desktop.api.getPopular();
      const detail = await window.desktop.api.getGallery(pop[0].id);
      await window.desktop.downloads.start(detail, 'cbz');
      return pop[0].id;
    })()`);

    // The worker-thread packer runs inside app.asar in the packaged app;
    // completion lands in the library record + download progress events.
    const deadline = Date.now() + 180_000;
    let downloaded = false;
    while (Date.now() < deadline && !downloaded) {
      downloaded = await cdp.evaluate<boolean>(
        `(async () => {
          const lib = await window.desktop.library.get();
          return lib.downloads.some((d) => d.galleryId === ${galleryId});
        })()`
      );
      if (!downloaded) await sleep(2000);
    }
    expect(downloaded, `CBZ download of gallery ${galleryId} never completed`).toBe(true);

    const offline = await cdp.evaluate<boolean>(
      `window.desktop.downloads.openOfflineGallery(${galleryId}).then(Boolean)`
    );
    expect(offline).toBe(true);
  }, 240_000);
});

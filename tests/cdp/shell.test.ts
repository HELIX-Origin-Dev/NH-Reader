import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CdpSession, cdpPort, resolveGalleryId, sleep } from '../helpers/cdp';

/**
 * CDP smoke tests for the shell: dashboard landing, floating dock,
 * Discover grid, Back with scroll restoration, global `#code` search,
 * and the reader's full-bleed chrome. Launched with an isolated profile
 * (default settings, English) by `scripts/test/cdp.mjs`.
 */
let cdp: CdpSession;

beforeAll(async () => {
  cdp = await CdpSession.connect(cdpPort());
  await cdp.waitForBridge();
  await cdp.evaluate(`(() => { location.hash = '#/dashboard'; return true; })()`);
}, 90_000);

afterAll(() => {
  cdp?.close();
});

describe('shell via CDP', () => {
  it('lands on the dashboard with dock, search and top bar', async () => {
    await cdp.waitFor(`location.hash === '#/dashboard' && document.querySelectorAll('nav button').length >= 5`, 60_000);
    const state = await cdp.evaluate<{ dockLabels: string[]; hasSearch: boolean }>(`(() => ({
      // Icon-only dock: labels live in aria-label/tooltip, not visible text.
      dockLabels: [...document.querySelectorAll('nav button')].map((b) => b.getAttribute('aria-label') ?? ''),
      hasSearch: Boolean(document.querySelector('input[type="search"]')),
    }))()`);
    expect(state.hasSearch).toBe(true);
    const brandIcon = await cdp.evaluate<number>(
      `(() => { const img = document.querySelector('header img'); return img ? img.naturalWidth : -1; })()`
    );
    expect(brandIcon).toBe(32);
    expect(state.dockLabels.join(' ')).toContain('Dashboard');
    expect(state.dockLabels.join(' ')).toContain('Discover');
    expect(state.dockLabels.join(' ')).toContain('Library');
    const hasRandom = await cdp.evaluate<boolean>(
      `Boolean(document.querySelector('[data-testid="dashboard-random"]'))`
    );
    expect(hasRandom).toBe(true);
  }, 120_000);

  it('restores Discover scroll position after Back from a gallery', async () => {
    await cdp.evaluate(`(() => { location.hash = '#/discover'; return true; })()`);
    // Live feed: tolerate transient fetch failures by clicking Retry.
    {
      const deadline = Date.now() + 90_000;
      let loaded = false;
      while (Date.now() < deadline && !loaded) {
        loaded = await cdp.evaluate(
          `document.querySelectorAll('main img').length > 0`
        );
        if (!loaded) {
          await cdp.evaluate(
            `document.querySelector('[data-testid="discover-retry"]')?.click() ?? true`
          );
          await sleep(2000);
        }
      }
      if (!loaded) throw new Error('discover feed never loaded (main img count stayed 0)');
    }
    // Wait until the page is actually scrollable before scrolling it.
    await cdp.waitFor(
      `(() => { const m = document.querySelector('main'); return m && m.scrollHeight > m.clientHeight + 100; })()`,
      30_000
    );

    const scrolledTo = await cdp.evaluate<number>(`(() => {
      const main = document.querySelector('main');
      main.scrollTop = 600;
      main.dispatchEvent(new Event('scroll', { bubbles: true }));
      return main.scrollTop;
    })()`);
    expect(scrolledTo).toBeGreaterThan(0);
    await sleep(800);

    await cdp.evaluate(`(() => {
      document.querySelector('main article[role="button"]')?.click();
      return true;
    })()`);
    await cdp.waitFor(`location.hash.startsWith('#/gallery/')`, 15_000);

    await cdp.evaluate(`(() => { history.back(); return true; })()`);
    await cdp.waitFor(`location.hash.startsWith('#/discover')`, 15_000);
    // Restoration retries until the async grid has height; allow it to land.
    try {
      await cdp.waitFor(`(document.querySelector('main')?.scrollTop ?? 0) > 0`, 20_000);
    } catch (err) {
      const diag = await cdp.evaluate(`(() => {
        const m = document.querySelector('main');
        const mem = window.__nhScrollMemory;
        return {
          hash: location.hash,
          scrollTop: m?.scrollTop ?? -1,
          scrollHeight: m?.scrollHeight ?? -1,
          clientHeight: m?.clientHeight ?? -1,
          imgs: document.querySelectorAll('main img').length,
          savedDiscover: mem?.targetFor('#/discover') ?? 'no-memory',
          hasDiscover: mem?.has('#/discover') ?? 'no-memory',
        };
      })()`);
      throw new Error(`scroll restore never landed. State: ${JSON.stringify(diag)} (scrolledTo=${scrolledTo})`, { cause: err });
    }
    const restored = await cdp.evaluate<number>(`document.querySelector('main')?.scrollTop ?? -1`);
    expect(Math.abs(restored - scrolledTo)).toBeLessThanOrEqual(4);
  }, 120_000);

  it('window controls sit flush right in min/max/close order (Windows/Linux)', async () => {
    await cdp.evaluate(`(() => { location.hash = '#/dashboard'; return true; })()`);
    await cdp.waitFor(`Boolean(document.querySelector('[data-testid="window-controls"]'))`, 15_000);
    const geo = await cdp.evaluate<{
      placement: string | null;
      innerWidth: number;
      buttons: Array<{ action: string | null; left: number; right: number; centerY: number }>;
      searchCenterY: number | null;
    }>(`(() => {
      const group = document.querySelector('[data-testid="window-controls"]');
      const search = document.querySelector('[data-testid="global-search"]');
      const sr = search?.getBoundingClientRect();
      return {
        placement: group?.getAttribute('data-placement') ?? null,
        innerWidth: window.innerWidth,
        buttons: [...(group?.querySelectorAll('button') ?? [])].map((b) => {
          const r = b.getBoundingClientRect();
          return { action: b.getAttribute('data-action'), left: r.left, right: r.right, centerY: r.top + r.height / 2 };
        }),
        searchCenterY: sr ? sr.top + sr.height / 2 : null,
      };
    })()`);
    const dump = JSON.stringify(geo);
    expect(geo.placement, dump).toBe('right');
    expect(geo.buttons.map((b) => b.action), dump).toEqual(['minimize', 'maximize', 'close']);
    const close = geo.buttons[2];
    expect(Math.abs(geo.innerWidth - (close?.right ?? -1)), dump).toBeLessThanOrEqual(3);
    const searchY = geo.searchCenterY ?? -999;
    for (const b of geo.buttons) {
      expect(Math.abs(b.centerY - searchY), dump).toBeLessThanOrEqual(6);
    }
  }, 120_000);

  it('discover random button opens a random doujin in the reader', async () => {
    await cdp.evaluate(`(() => { location.hash = '#/discover'; return true; })()`);
    await cdp.waitFor(`Boolean(document.querySelector('[data-testid="discover-random"]'))`, 30_000);
    await cdp.clickTestId('discover-random');
    await cdp.waitFor(`location.hash.startsWith('#/read/')`, 30_000);
  }, 120_000);

  it('settings Filters entry opens the filters child window', async () => {
    await cdp.evaluate(`(() => { location.hash = '#/settings'; return true; })()`);
    await cdp.waitFor(`Boolean(document.querySelector('[data-testid="settings-filters-open"]'))`, 15_000);
    await cdp.clickTestId('settings-filters-open');
    await cdp.waitFor(
      `Boolean(document.querySelector('[data-testid="filters-window"]')) &&
       Boolean(document.querySelector('[data-testid="filters-page"]'))`,
      15_000
    );
    await cdp.clickTestId('filters-close');
    await cdp.waitFor(`document.querySelector('[data-testid="filters-window"]') === null`, 15_000);
  }, 120_000);

  it('filters tag browser pages by type and cycles chip state', async () => {
    await cdp.evaluate(`(() => { location.hash = '#/settings'; return true; })()`);
    await cdp.waitFor(`Boolean(document.querySelector('[data-testid="settings-filters-open"]'))`, 15_000);
    await cdp.clickTestId('settings-filters-open');
    await cdp.waitFor(`Boolean(document.querySelector('[data-testid="filters-page"]'))`, 15_000);

    await cdp.clickTestId('filters-type-character');
    await cdp.waitFor(
      `document.querySelectorAll('[data-testid="tag-browser-grid"] button').length > 0`,
      30_000
    );

    // Clicking a chip cycles it into the filter rules (persisted via bridge).
    const firstTagId = await cdp.evaluate<number>(
      `Number(document.querySelector('[data-testid="tag-browser-grid"] button')?.dataset.tagId)`
    );
    expect(firstTagId).toBeGreaterThan(0);
    // Drive the cycle from whatever state the chip starts in: click until
    // the tag lands in requiredTags (off → filter, block → off → filter).
    const readInRequired = () =>
      cdp.evaluate<boolean>(
        `window.desktop.settings.get().then((s) => s.filters.requiredTags.some((t) => t.id === ${firstTagId}))`
      );
    let inRequired = await readInRequired();
    for (let attempt = 0; attempt < 3 && !inRequired; attempt++) {
      await cdp.evaluate(
        `(document.querySelector('[data-testid="tag-chip-${firstTagId}"]'))?.click()`
      );
      await sleep(900);
      inRequired = await readInRequired();
    }
    if (!inRequired) {
      const dump = await cdp.evaluate(
        `window.desktop.settings.get().then((s) => JSON.stringify({
          required: s.filters.requiredTags.map((t) => t.id),
          excluded: s.filters.excludedTags.map((t) => t.id),
          chipClass: document.querySelector('[data-testid="tag-chip-${firstTagId}"]')?.className ?? 'gone',
        }))`
      );
      throw new Error(`chip cycle never landed in requiredTags. state=${dump}`);
    }
    expect(inRequired).toBe(true);

    // Pagination advances the listing.
    await cdp.clickTestId('tag-browser-next');
    await cdp.waitFor(
      `document.querySelector('[data-testid="tag-browser-grid"] button[data-tag-id="${firstTagId}"]') === null`,
      30_000
    );
  }, 180_000);

  it('blacklist child window toggles tags, greys filter chips, and searches', async () => {
    // Blacklist management lives in Settings now (Filters is tags/filters only).
    await cdp.evaluate(`(() => { location.hash = '#/settings'; return true; })()`);
    await cdp.waitFor(`Boolean(document.querySelector('[data-testid="blacklist-open"]'))`, 15_000);
    await cdp.clickTestId('blacklist-open');
    await cdp.waitFor(`Boolean(document.querySelector('[data-testid="blacklist-window"]'))`, 15_000);

    // The window's own tag browser (scoped: the page browser is mounted
    // behind the overlay). Pick its first chip and blacklist it.
    await cdp.waitFor(
      `document.querySelectorAll('[data-testid="blacklist-window"] [data-testid="tag-browser-grid"] button').length > 0`,
      30_000
    );
    const tagId = await cdp.evaluate<number>(
      `Number(document.querySelector('[data-testid="blacklist-window"] [data-testid="tag-browser-grid"] button')?.dataset.tagId)`
    );
    expect(tagId).toBeGreaterThan(0);
    await cdp.evaluate(
      `(document.querySelector('[data-testid="blacklist-window"] [data-testid="tag-chip-${tagId}"]'))?.click()`
    );
    await cdp.waitFor(
      `window.desktop.settings.get().then((s) => s.filters.blacklistTags.some((t) => t.id === ${tagId}))`,
      15_000
    );

    // Search narrows the window browser's choices.
    await cdp.evaluate(`(() => {
      const input = document.querySelector('[data-testid="blacklist-window"] [data-testid="tag-browser-search"]');
      if (!input) return false;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter?.call(input, 'mi');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await sleep(1500);
    await cdp.evaluate(`(() => {
      const input = document.querySelector('[data-testid="blacklist-window"] [data-testid="tag-browser-search"]');
      if (!input) return false;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter?.call(input, '');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    await cdp.waitFor(
      `document.querySelectorAll('[data-testid="blacklist-window"] [data-testid="tag-browser-grid"] button').length > 0`,
      30_000
    );

    // Close, then open the filters window fresh (still on Settings):
    // the blacklisted chip is greyed out (disabled) there.
    await cdp.clickTestId('blacklist-close');
    await cdp.waitFor(`document.querySelector('[data-testid="blacklist-window"]') === null`, 15_000);
    await cdp.clickTestId('settings-filters-open');
    await cdp.waitFor(`Boolean(document.querySelector('[data-testid="filters-window"]'))`, 15_000);
    await cdp.waitFor(
      `document.querySelectorAll('[data-testid="filters-window"] [data-testid="tag-browser-grid"] button').length > 0`,
      30_000
    );
    const chipState = await cdp.evaluate<string>(`(() => {
      const chip = document.querySelector('[data-testid="filters-window"] [data-testid="tag-chip-${tagId}"]');
      if (!chip) return 'not-on-page';
      return (chip).disabled ? 'disabled' : 'enabled';
    })()`);
    await cdp.clickTestId('filters-close').catch(() => undefined);
    expect(['disabled', 'not-on-page']).toContain(chipState);

    // Clean up: remove it from the blacklist via the window list chip
    // (entry point is the Settings page now).
    await cdp.evaluate(`(() => { location.hash = '#/settings'; return true; })()`);
    await cdp.waitFor(`Boolean(document.querySelector('[data-testid="blacklist-open"]'))`, 15_000);
    await cdp.clickTestId('blacklist-open');
    await cdp.waitFor(`Boolean(document.querySelector('[data-testid="blacklist-window"]'))`, 15_000);
    await cdp.evaluate(
      `(document.querySelector('[data-testid="blacklist-chip-${tagId}"]'))?.click()`
    );
    await cdp.waitFor(
      `window.desktop.settings.get().then((s) => !s.filters.blacklistTags.some((t) => t.id === ${tagId}))`,
      15_000
    );
    await cdp.clickTestId('blacklist-close');
  }, 240_000);

  it('adshield pill is a shield-only chip with a working state', async () => {
    await cdp.evaluate(`(() => { location.hash = '#/dashboard'; return true; })()`);
    await cdp.waitFor(`Boolean(document.querySelector('[data-testid="adshield-pill"]'))`, 15_000);
    const pill = await cdp.evaluate<{ text: string; state: string | null; hasIcon: boolean }>(`(() => {
      const el = document.querySelector('[data-testid="adshield-pill"]');
      return {
        text: el?.textContent?.trim() ?? '',
        state: el?.getAttribute('data-state') ?? null,
        hasIcon: Boolean(el?.querySelector('svg')),
      };
    })()`);
    // Shield icon only (optional blocked count) — never the word "AdShield".
    expect(pill.text).not.toContain('AdShield');
    expect(pill.hasIcon).toBe(true);
    expect(['disabled', 'working', 'not-working']).toContain(pill.state);

    // The persisted Settings toggle drives the pill: off → disabled.
    await cdp.evaluate(`(() => { location.hash = '#/settings'; return true; })()`);
    await cdp.waitFor(`Boolean(document.querySelector('[data-testid="adshield-toggle"]'))`, 15_000);
    await cdp.evaluate(`(document.querySelector('[data-testid="adshield-toggle"]'))?.click()`);
    await cdp.waitFor(
      `window.desktop.settings.get().then((s) => s.adshieldEnabled === false)`,
      15_000
    );
    await cdp.waitFor(
      `document.querySelector('[data-testid="adshield-pill"]')?.getAttribute('data-state') === 'disabled'`,
      15_000
    );
    await cdp.evaluate(`(document.querySelector('[data-testid="adshield-toggle"]'))?.click()`);
    await cdp.waitFor(
      `window.desktop.settings.get().then((s) => s.adshieldEnabled === true)`,
      15_000
    );
  }, 180_000);

  it('appearance select switches light/dark theme', async () => {
    await cdp.evaluate(`(() => { location.hash = '#/settings'; return true; })()`);
    await cdp.waitFor(`Boolean(document.querySelector('[data-testid="theme-select"]'))`, 15_000);
    const setTheme = (value: string) =>
      cdp.evaluate(`(() => {
        const sel = document.querySelector('[data-testid="theme-select"]');
        if (!sel) return false;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
        setter?.call(sel, '${value}');
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
    await setTheme('light');
    await cdp.waitFor(`document.documentElement.dataset.theme === 'light'`, 15_000);
    const lightBg = await cdp.evaluate<string>(
      `getComputedStyle(document.body).backgroundColor`
    );
    expect(lightBg).not.toBe('rgb(9, 11, 18)');
    await setTheme('dark');
    await cdp.waitFor(`document.documentElement.dataset.theme === 'dark'`, 15_000);
    const darkBg = await cdp.evaluate<string>(
      `getComputedStyle(document.body).backgroundColor`
    );
    expect(darkBg).toBe('rgb(9, 11, 18)');
  }, 120_000);

  it('global search jumps on #code', async () => {
    const galleryId = await resolveGalleryId(cdp);
    await cdp.evaluate(`(() => { location.hash = '#/dashboard'; return true; })()`);
    await sleep(600);
    const result = await cdp.evaluate<string>(`(() => {
      const input = document.querySelector('[data-testid="global-search"]');
      if (!input) return 'no input';
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter?.call(input, '#${galleryId}');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.form?.requestSubmit();
      return 'submitted';
    })()`);
    expect(result).toBe('submitted');
    await cdp.waitFor(`location.hash === '#/gallery/${galleryId}'`, 15_000);

    // Gallery completion: local favourite toggle persists via the
    // library, pages preview renders, explicit download formats exist.
    await cdp.waitFor(
      `Boolean(document.querySelector('[data-testid="gallery-local-favourite"]'))`,
      30_000
    );
    await cdp.clickTestId('gallery-local-favourite');
    await cdp.waitFor(
      `window.desktop.library.get().then((l) => l.localFavorites.some((f) => f.galleryId === ${galleryId}))`,
      15_000
    );
    await cdp.clickTestId('gallery-local-favourite');
    await cdp.waitFor(
      `window.desktop.library.get().then((l) => !l.localFavorites.some((f) => f.galleryId === ${galleryId}))`,
      15_000
    );
    const galleryBits = await cdp.evaluate<{ preview: boolean; cbz: boolean; folder: boolean }>(`(() => ({
      preview: Boolean(document.querySelector('[data-testid="gallery-pages-preview"]')),
      cbz: Boolean(document.querySelector('[data-testid="gallery-download-cbz"]')),
      folder: Boolean(document.querySelector('[data-testid="gallery-download-folder"]')),
    }))()`);
    expect(galleryBits.preview).toBe(true);
    expect(galleryBits.cbz).toBe(true);
    expect(galleryBits.folder).toBe(true);

    // A pasted nhentai.net gallery URL in global search opens it directly.
    await cdp.evaluate(`(() => { location.hash = '#/dashboard'; return true; })()`);
    await sleep(500);
    const pasted = await cdp.evaluate<string>(`(() => {
      const input = document.querySelector('[data-testid="global-search"]');
      if (!input) return 'no input';
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter?.call(input, 'https://nhentai.net/g/${galleryId}/');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.form?.requestSubmit();
      return 'submitted';
    })()`);
    expect(pasted).toBe('submitted');
    await cdp.waitFor(`location.hash === '#/gallery/${galleryId}'`, 15_000);
  }, 180_000);

  it('reader is full-bleed (no dock) with its HUD present', async () => {
    const galleryId = await resolveGalleryId(cdp);
    await cdp.evaluate(`(() => { location.hash = '#/read/${galleryId}/1'; return true; })()`);
    await cdp.waitFor(
      `Boolean(document.querySelector('[data-testid="reader-mode-webtoon"]'))`,
      30_000
    );
    // The shell dock is the nav carrying the destination labels; the
    // reader's own footer is also a <nav>, so match on content, not tag.
    const chrome = await cdp.evaluate<{ dock: boolean; topbarPills: number }>(`(() => ({
      dock: [...document.querySelectorAll('nav')].some((n) => {
        const text = n.textContent ?? '';
        return text.includes('Dashboard') && text.includes('Discover');
      }),
      topbarPills: document.querySelectorAll('header input[type="search"]').length,
    }))()`);
    expect(chrome.dock).toBe(false);
    expect(chrome.topbarPills).toBe(0);

    await cdp.evaluate(`(() => { location.hash = '#/dashboard'; return true; })()`);
  }, 120_000);
});

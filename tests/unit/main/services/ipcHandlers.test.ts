import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

vi.mock('electron', async () => {
  const { createElectronMock } = await import('../../../helpers/electronMock');
  return createElectronMock();
});

import { registerIpcHandlers, type IpcServices } from '../../../../src/main/services/ipcHandlers';
import { IpcChannel, IpcEvent } from '../../../../src/shared/ipc';
import { CloudflareChallengeError } from '../../../../src/main/services/nhentaiClient';
import { electronMock, FakeWindow, resetElectronMock } from '../../../helpers/electronMock';

type Handler = (...args: unknown[]) => unknown;

function handler(channel: string): Handler {
  const fn = electronMock.ipcMainHandlers.get(channel);
  if (!fn) throw new Error(`no handler registered for ${channel}`);
  return fn;
}

/** Every channel the contract declares, flattened across feature groups. */
function contractChannels(): string[] {
  return Object.values(IpcChannel).flatMap((group) => Object.values(group));
}

function makeServices(): IpcServices {
  return {
    store: {
      // Registration wires these immediately — bare objects are not enough.
      onSettingsChanged: () => () => {},
      onLibraryChanged: () => () => {},
    },
    auth: {},
    client: {},
    downloads: {},
    adShield: {},
  } as unknown as IpcServices;
}

beforeEach(() => {
  resetElectronMock();
});

afterEach(() => {
  resetElectronMock();
});

// ── Contract completeness ─────────────────────────────────────────────────

describe('IPC registration completeness', () => {
  it('registers a handler for every channel the contract declares', () => {
    registerIpcHandlers(makeServices());

    // The regression this guards: channels declared in the contract but
    // never registered — every call rejects with "no handler registered".
    const missing = contractChannels().filter((c) => !electronMock.ipcMainHandlers.has(c));
    expect(missing).toEqual([]);
  });

  it('registers nothing outside the contract', () => {
    registerIpcHandlers(makeServices());
    const declared = new Set(contractChannels());
    const extras = [...electronMock.ipcMainHandlers.keys()].filter((c) => !declared.has(c));
    expect(extras).toEqual([]);
  });
});

// ── Delegation ────────────────────────────────────────────────────────────

describe('IPC delegation', () => {
  it('routes settings.get to the store and returns its result', async () => {
    const services = makeServices();
    (services.store as { getSettings: unknown }).getSettings = vi.fn(() => ({ theme: 'dark' }));
    registerIpcHandlers(services);

    // The handler is synchronous; `ipcRenderer.invoke` supplies the promise.
    expect(handler(IpcChannel.settings.get)({})).toEqual({ theme: 'dark' });
  });

  it('coerces adshield.toggle payloads to booleans', async () => {
    const services = makeServices();
    const setEnabled = vi.fn(() => ({
      enabled: true,
      working: true,
      blockedCount: 0,
      recentBlockedDomains: [],
    }));
    (services.adShield as { setEnabled: unknown }).setEnabled = setEnabled;
    registerIpcHandlers(services);

    await handler(IpcChannel.adshield.toggle)({}, { enabled: 1 });
    expect(setEnabled).toHaveBeenCalledWith(true);

    await handler(IpcChannel.adshield.toggle)({}, { enabled: 0 });
    expect(setEnabled).toHaveBeenCalledWith(false);
  });

  it('rejects download:start without a gallery payload', () => {
    registerIpcHandlers(makeServices());
    expect(() => handler(IpcChannel.downloads.start)({}, { format: 'cbz' })).toThrow(
      /requires a gallery/
    );
  });

  it('reveals archive files and opens folder downloads', async () => {
    const services = makeServices();
    (services.store as { getLibrary: unknown }).getLibrary = () => ({
      downloads: [
        { galleryId: 1, outputPath: 'D:\\comics\\a.cbz' },
        { galleryId: 2, outputPath: 'D:\\comics\\b' },
        { galleryId: 3, outputPath: 'D:\\comics\\c.cbr' },
      ],
    });
    registerIpcHandlers(services);

    await handler(IpcChannel.downloads.openFolder)({}, { galleryId: 1 });
    await handler(IpcChannel.downloads.openFolder)({}, { galleryId: 2 });
    await handler(IpcChannel.downloads.openFolder)({}, { galleryId: 3 });

    // Archives are revealed (the file itself); folders are opened.
    expect(electronMock.revealedItems).toEqual(['D:\\comics\\a.cbz', 'D:\\comics\\c.cbr']);
    expect(electronMock.openedPaths).toEqual(['D:\\comics\\b']);
  });

  it('passes search parameters through to the client untouched', async () => {
    const services = makeServices();
    const search = vi.fn(() => Promise.resolve({ result: [], num_pages: 0, per_page: 25 }));
    (services.client as { search: unknown }).search = search;
    registerIpcHandlers(services);

    await handler(IpcChannel.api.search)({}, { query: 'tag:test', sort: 'popular', page: 3 });
    expect(search).toHaveBeenCalledWith('tag:test', 'popular', 3);
  });

  it('closes the login dependency loop with the client profile fetcher', async () => {
    const services = makeServices();
    const loginWithApiKey = vi.fn(() => Promise.resolve({ signedIn: true }));
    const getCurrentUser = vi.fn(() => Promise.resolve(null));
    (services.auth as { loginWithApiKey: unknown }).loginWithApiKey = loginWithApiKey;
    (services.client as { getCurrentUser: unknown }).getCurrentUser = getCurrentUser;
    registerIpcHandlers(services);

    await handler(IpcChannel.auth.loginApiKey)({}, { apiKey: 'abc' });
    expect(loginWithApiKey).toHaveBeenCalledWith('abc', expect.any(Function));

    // The second argument must be the client's fetcher, invoked lazily.
    const fetcher = (loginWithApiKey.mock.calls[0] as unknown[])[1] as () => Promise<unknown>;
    await fetcher();
    expect(getCurrentUser).toHaveBeenCalled();
  });
});

// ── Events ────────────────────────────────────────────────────────────────

describe('IPC events', () => {
  it('turns Cloudflare challenges into the contract event and still rejects', async () => {
    electronMock.windows.push(new FakeWindow({}));
    const services = makeServices();
    (services.client as { getPopular: unknown }).getPopular = vi.fn(() =>
      Promise.reject(new CloudflareChallengeError())
    );
    registerIpcHandlers(services);

    await expect(handler(IpcChannel.api.popular)({})).rejects.toThrow(CloudflareChallengeError);
    expect(
      electronMock.sentEvents.some((e) => e.channel === IpcEvent.cloudflareRequired)
    ).toBe(true);
  });

  it('does not broadcast the Cloudflare event for unrelated errors', async () => {
    electronMock.windows.push(new FakeWindow({}));
    const services = makeServices();
    (services.client as { getPopular: unknown }).getPopular = vi.fn(() =>
      Promise.reject(new Error('network down'))
    );
    registerIpcHandlers(services);

    await expect(handler(IpcChannel.api.popular)({})).rejects.toThrow('network down');
    expect(electronMock.sentEvents).toEqual([]);
  });

  it('broadcasts settings and library changes on contract channels', () => {
    electronMock.windows.push(new FakeWindow({}));
    const services = makeServices();
    let settingsListener: ((s: unknown) => void) | undefined;
    let libraryListener: ((l: unknown) => void) | undefined;

    (services.store as { onSettingsChanged: unknown }).onSettingsChanged = (
      cb: (s: unknown) => void
    ) => {
      settingsListener = cb;
      return () => {};
    };
    (services.store as { onLibraryChanged: unknown }).onLibraryChanged = (
      cb: (l: unknown) => void
    ) => {
      libraryListener = cb;
      return () => {};
    };
    registerIpcHandlers(services);

    settingsListener?.({ theme: 'dark' });
    libraryListener?.({ collections: [] });

    expect(electronMock.sentEvents).toContainEqual({
      channel: IpcEvent.settingsChanged,
      payload: { theme: 'dark' },
    });
    expect(electronMock.sentEvents).toContainEqual({
      channel: IpcEvent.libraryChanged,
      payload: { collections: [] },
    });
  });
});

describe('preload channel constants', () => {
  it('mirror the shared registry exactly (sandboxed preload cannot import it)', () => {
    const source = fs.readFileSync(path.join(process.cwd(), 'src/preload/index.ts'), 'utf8');
    const shared = new Set([...contractChannels(), ...Object.values(IpcEvent)]);
    const inlined = new Set(
      [
        ...source.matchAll(
          /'(?:app|win|api|auth|cf|settings|filters|privacy|library|download|adshield|evt):[^']*'/g
        ),
      ].map((m) => m[0].slice(1, -1))
    );
    expect([...inlined].sort()).toEqual([...shared].sort());
    // Runtime imports of the shared module would break the sandboxed
    // preload at startup; type-only imports are erased and stay allowed.
    const sharedImports = source
      .split('\n')
      .filter((line) => line.includes("from '../shared/ipc'"));
    expect(sharedImports.every((line) => line.includes('import type'))).toBe(true);
  });
});

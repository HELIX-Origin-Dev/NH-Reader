/**
 * Controllable mock of the `electron` module for main-process tests.
 *
 * The real `electron` cannot be imported outside an Electron runtime, so these
 * tests substitute a small in-memory stand-in. The surface is intentionally
 * limited to what the services under test actually touch — extend it as new
 * API surface is used, rather than importing a heavyweight mocking library.
 *
 * Usage in a suite:
 *
 *   vi.mock('electron', async () => {
 *     const { createElectronMock } = await import('../helpers/electronMock');
 *     return createElectronMock();
 *   });
 *
 *   import { electronMock } from '../helpers/electronMock';
 *   electronMock.encryptionAvailable = false;
 */

export interface ElectronMockState {
  /** Toggle `safeStorage.isAsyncEncryptionAvailable()`. */
  encryptionAvailable: boolean;
  /** Backing store for the mocked `safeStorage` cipher. */
  encryptedValues: Map<string, Buffer>;
  /** Handler backing `session.fromPartition(...).fetch(...)`. */
  sessionFetch: (url: string, init?: RequestInit) => Promise<Response>;
  /** BrowserWindow instances created during the test. */
  windows: FakeWindow[];
  /** When true, a created window fires `closed` on its next tick. */
  autoCloseWindows: boolean;
  /** Channel → handler, as registered through `ipcMain.handle`. */
  ipcMainHandlers: Map<string, (...args: unknown[]) => unknown>;
  /** Events pushed through `webContents.send`, in order. */
  sentEvents: Array<{ channel: string; payload: unknown }>;
  /** URLs handed to `shell.openExternal`. */
  openedExternal: string[];
  /** Paths handed to `shell.openPath`. */
  openedPaths: string[];
  /** Paths passed to `shell.showItemInFolder`. */
  revealedItems: string[];
  /** True once `app.quit()` was called. */
  quitCalled: boolean;
  /** When true, mocked `decryptStringAsync` throws. */
  decryptThrows: boolean;
  /** How many initial decrypts report `shouldReEncrypt: true`. */
  decryptReEncryptTimes: number;
}

export const electronMock: ElectronMockState = {
  encryptionAvailable: true,
  encryptedValues: new Map(),
  sessionFetch: async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
  windows: [],
  autoCloseWindows: false,
  ipcMainHandlers: new Map(),
  sentEvents: [],
  openedExternal: [],
  openedPaths: [],
  revealedItems: [],
  quitCalled: false,
  decryptThrows: false,
  decryptReEncryptTimes: 0,
};

/** Reset all mutable state between tests. */
export function resetElectronMock(): void {
  electronMock.encryptionAvailable = true;
  electronMock.encryptedValues.clear();
  electronMock.windows = [];
  electronMock.autoCloseWindows = false;
  electronMock.sessionFetch = async () =>
    new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  electronMock.ipcMainHandlers.clear();
  electronMock.sentEvents.length = 0;
  electronMock.openedExternal.length = 0;
  electronMock.openedPaths.length = 0;
  electronMock.revealedItems.length = 0;
  electronMock.quitCalled = false;
  electronMock.decryptThrows = false;
  electronMock.decryptReEncryptTimes = 0;
}

// ── Fake BrowserWindow ────────────────────────────────────────────────────

type Listener = (...args: unknown[]) => void;

export class FakeWindow {
  readonly options: Record<string, unknown>;
  private readonly listeners = new Map<string, Listener[]>();
  destroyed = false;
  closed = false;
  loadedUrl: string | null = null;

  constructor(options: Record<string, unknown>) {
    this.options = options;
  }

  on(event: string, listener: Listener): this {
    const list = this.listeners.get(event) ?? [];
    list.push(listener);
    this.listeners.set(event, list);
    return this;
  }

  emit(event: string, ...args: unknown[]): void {
    for (const listener of this.listeners.get(event) ?? []) listener(...args);
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.destroyed = true;
    this.emit('closed');
  }

  loadURL(url: string): Promise<void> {
    this.loadedUrl = url;
    return Promise.resolve();
  }

  readonly webContents = {
    setWindowOpenHandler: () => ({ action: 'deny' as const }),
    send: (channel: string, payload: unknown) => {
      electronMock.sentEvents.push({ channel, payload });
    },
  };
}

// ── Module factory ────────────────────────────────────────────────────────

export function createElectronMock(): Record<string, unknown> {
  return {
    session: {
      fromPartition: (name: string) => ({
        partition: name,
        fetch: (url: string, init?: RequestInit) => electronMock.sessionFetch(url, init),
      }),
    },

    safeStorage: {
      // Async-only surface, mirroring current Electron: the deprecated
      // synchronous trio is intentionally absent so a regression to it
      // fails loudly here instead of warning at runtime.
      isAsyncEncryptionAvailable: async () => electronMock.encryptionAvailable,
      encryptStringAsync: async (plain: string) => {
        // Deliberately not real encryption — only distinguishable from
        // plaintext so tests can assert the vault was not written in the clear.
        const buf = Buffer.from(`enc:${plain}`, 'utf8');
        electronMock.encryptedValues.set(buf.toString('base64'), buf);
        return buf;
      },
      decryptStringAsync: async (buf: Buffer) => {
        if (electronMock.decryptThrows) throw new Error('mock decrypt failure');
        const text = buf.toString('utf8');
        const shouldReEncrypt = electronMock.decryptReEncryptTimes > 0;
        if (shouldReEncrypt) electronMock.decryptReEncryptTimes -= 1;
        return { shouldReEncrypt, result: text.startsWith('enc:') ? text.slice(4) : text };
      },
    },

    ipcMain: {
      handle: (channel: string, fn: (...args: unknown[]) => unknown) => {
        electronMock.ipcMainHandlers.set(channel, fn);
      },
      removeHandler: (channel: string) => {
        electronMock.ipcMainHandlers.delete(channel);
      },
    },

    shell: {
      openExternal: async (url: string) => {
        electronMock.openedExternal.push(url);
        return true;
      },
      openPath: async (target: string) => {
        electronMock.openedPaths.push(target);
        return '';
      },
      showItemInFolder: (target: string) => {
        electronMock.revealedItems.push(target);
      },
    },

    dialog: {
      showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
      showSaveDialog: async () => ({ canceled: true, filePath: undefined }),
    },

    app: {
      getName: () => 'nh-reader',
      getVersion: () => '0.0.0-test',
      quit: () => {
        electronMock.quitCalled = true;
      },
    },

    BrowserWindow: class {
      readonly instance: FakeWindow;
      constructor(options: Record<string, unknown>) {
        this.instance = new FakeWindow(options);
        electronMock.windows.push(this.instance);
        if (electronMock.autoCloseWindows) {
          queueMicrotask(() => this.instance.close());
        }
      }
      // Delegate the members AuthService touches.
      on(event: string, listener: Listener) {
        return this.instance.on(event, listener);
      }
      isDestroyed() {
        return this.instance.isDestroyed();
      }
      close() {
        return this.instance.close();
      }
      loadURL(url: string) {
        return this.instance.loadURL(url);
      }
      get webContents() {
        return this.instance.webContents;
      }

      static getAllWindows(): FakeWindow[] {
        return electronMock.windows;
      }
      static fromWebContents(): FakeWindow | null {
        return electronMock.windows[0] ?? null;
      }
    },
  };
}

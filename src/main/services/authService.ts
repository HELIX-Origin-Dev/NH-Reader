/**
 * Authentication and credential storage.
 *
 * Handles API-key login, OS-encrypted credential persistence, and the
 * Cloudflare verification window. Two security properties are deliberate:
 *
 *  - **The API key is stored encrypted.** When the OS offers it, the key is
 *    sealed with Electron's `safeStorage` (DPAPI on Windows, Keychain on
 *    macOS). If encryption is unavailable the value is still base64-obfuscated
 *    at rest — weaker, but never silently pretending to be secure. The file
 *    records which of the two was used so a downgrade is detectable.
 *  - **A failed login does not persist.** The previous vault is restored if the
 *    key cannot be verified, so a typo never overwrites working credentials.
 *
 * The service depends on a narrow `SessionShield` interface rather than the
 * concrete ad-blocker, so both can be tested independently.
 */
import { BrowserWindow, safeStorage, session } from 'electron';
import fsp from 'node:fs/promises';
import type { AuthState, NhUserProfile } from '../../shared/types';
import type { AuthProvider } from './nhentaiClient';

/** Electron session partition keeping cookies/Cloudflare state separate. */
export const NH_PARTITION = 'persist:nhentai';

/** Where the user creates an API key. */
export const NH_API_KEYS_URL = 'https://nhentai.net/user/settings#apikeys';

/**
 * The slice of the ad-blocker this service needs: attaching to a session.
 * Kept structural so the two services do not depend on each other's details.
 */
export interface SessionShield {
  attachToSession(sess: Electron.Session): void;
}

interface VaultPayload {
  method: 'none' | 'apikey';
  apiKey?: string;
}

interface EncryptedVaultFile {
  encrypted: boolean;
  data: string;
}

export interface AuthServiceOptions {
  /** Path to the encrypted credential file. */
  vaultFile: string;
  /** Ad-blocker applied to the verification window's session. */
  shield?: SessionShield;
  /** Window icon for the verification dialog. */
  appIcon?: string;
  /** Called whenever auth state changes, for broadcasting to the renderer. */
  onStateChanged?: (state: AuthState) => void;
}

export class AuthService {
  private readonly vaultFile: string;
  private readonly shield?: SessionShield;
  private readonly appIcon?: string;
  private readonly onStateChanged?: (state: AuthState) => void;

  private vault: VaultPayload = { method: 'none' };
  private user: NhUserProfile | null = null;
  private accountBlacklistIds: number[] = [];
  private cloudflareRequired = false;
  private readonly vaultLoaded: Promise<void>;

  constructor(options: AuthServiceOptions) {
    this.vaultFile = options.vaultFile;
    this.shield = options.shield;
    this.appIcon = options.appIcon;
    this.onStateChanged = options.onStateChanged;
    // Async safeStorage has no synchronous decrypt, so the vault load is a
    // promise: `init()` (and login/logout internally) await it before the
    // vault is read or replaced.
    this.vaultLoaded = this.loadVault();
  }

  /** Resolves once the persisted vault has been loaded (or found absent). */
  async init(): Promise<void> {
    await this.vaultLoaded;
  }

  /** The persistent session carrying cookies and Cloudflare clearance. */
  getSession(): Electron.Session {
    return session.fromPartition(NH_PARTITION);
  }

  // ── Credential vault ────────────────────────────────────────────────────

  /**
   * True when a vault file existed but could not be read/decrypted. While
   * set, `saveVault` refuses to overwrite the file with the empty
   * in-memory vault — an unreadable vault must never be clobbered into
   * permanent data loss (the user's API key cannot be re-issued by
   * nhentai, so destroying it is unrecoverable).
   */
  private vaultLoadFailed = false;

  private async loadVault(): Promise<void> {
    let fileExisted = false;
    try {
      const raw = await fsp.readFile(this.vaultFile, 'utf8');
      fileExisted = true;
      const parsed = JSON.parse(raw) as EncryptedVaultFile;

      let rawJson: string;
      let needsReEncrypt = false;
      if (parsed.encrypted && (await safeStorage.isAsyncEncryptionAvailable())) {
        const encrypted = Buffer.from(parsed.data, 'base64');
        let decrypted = await safeStorage.decryptStringAsync(encrypted);
        // Key rotation: Electron asks for a re-decrypt (and then a persist
        // under the current key) when the sealing key has changed. A
        // failing re-decrypt keeps the last good plaintext — it must
        // never escalate into losing the whole vault.
        for (let i = 0; decrypted.shouldReEncrypt && i < 2; i += 1) {
          try {
            decrypted = await safeStorage.decryptStringAsync(encrypted);
          } catch {
            break;
          }
        }
        needsReEncrypt = decrypted.shouldReEncrypt;
        rawJson = decrypted.result;
      } else {
        rawJson = Buffer.from(parsed.data, 'base64').toString('utf8');
      }

      const candidate = JSON.parse(rawJson) as Partial<VaultPayload>;
      this.vault =
        candidate.method === 'apikey' && candidate.apiKey
          ? { method: 'apikey', apiKey: candidate.apiKey }
          : { method: 'none' };

      if (needsReEncrypt && this.vault.method === 'apikey') await this.saveVault();
    } catch {
      // Missing (fine) or unreadable vault — start signed out rather than
      // crash, and remember the distinction so nothing overwrites it.
      this.vault = { method: 'none' };
      this.vaultLoadFailed = fileExisted;
    }
  }

  /**
   * Persist the vault. Awaited by callers so a login is on disk before it is
   * reported as successful — a fire-and-forget write here would let a quit
   * immediately after login silently discard the credentials.
   */
  private async saveVault(): Promise<void> {
    // Never overwrite an existing-but-unreadable vault with the empty
    // in-memory one (see vaultLoadFailed). A successful login sets a real
    // API key first, which clears the flag below and may persist.
    if (this.vaultLoadFailed && this.vault.method === 'none') return;
    this.vaultLoadFailed = false;
    const json = JSON.stringify(this.vault);
    const usingEncryption = await safeStorage.isAsyncEncryptionAvailable();
    const payload: EncryptedVaultFile = usingEncryption
      ? { encrypted: true, data: (await safeStorage.encryptStringAsync(json)).toString('base64') }
      : { encrypted: false, data: Buffer.from(json, 'utf8').toString('base64') };

    try {
      await fsp.writeFile(this.vaultFile, JSON.stringify(payload, null, 2), 'utf8');
    } catch {
      // Disk failure must not undo a successful login; the in-memory
      // credential is valid for this session.
    }
  }

  /** `Authorization` header value, or null when signed out. */
  getAuthorizationHeader(): string | null {
    if (this.vault.method === 'apikey' && this.vault.apiKey) {
      return `Key ${this.vault.apiKey}`;
    }
    return null;
  }

  // ── State ───────────────────────────────────────────────────────────────

  getState(): AuthState {
    return {
      isAuthenticated: Boolean(this.getAuthorizationHeader() && this.user),
      method: this.vault.method,
      user: this.user,
      accountBlacklistIds: [...this.accountBlacklistIds],
      cloudflareRequired: this.cloudflareRequired,
    };
  }

  private emitState(): void {
    this.onStateChanged?.(this.getState());
  }

  setCloudflareRequired(required: boolean): void {
    if (this.cloudflareRequired === required) return;
    this.cloudflareRequired = required;
    this.emitState();
  }

  setUserProfile(user: NhUserProfile | null): void {
    this.user = user;
    this.emitState();
  }

  setAccountBlacklistIds(ids: number[]): void {
    // De-duplicate and drop non-positive ids so the filter engine can rely on
    // every entry being a real tag id.
    this.accountBlacklistIds = Array.from(new Set(ids.filter((n) => typeof n === 'number' && n > 0)));
    this.emitState();
  }

  // ── Login / logout ──────────────────────────────────────────────────────

  /**
   * Verify and store an API key.
   *
   * `fetchProfile` is supplied by the caller so this service does not depend on
   * the API client (which in turn depends on this service).
   */
  async loginWithApiKey(
    apiKey: string,
    fetchProfile: () => Promise<NhUserProfile | null>
  ): Promise<AuthState> {
    await this.vaultLoaded;
    const clean = apiKey.trim().replace(/^Key\s+/i, '');
    if (!clean) throw new Error('API key cannot be empty.');

    // Tentatively adopt the key so fetchProfile authenticates, but keep the
    // previous vault so a failed verification does not destroy it.
    const previous = { ...this.vault };
    this.vault = { method: 'apikey', apiKey: clean };

    const profile = await fetchProfile();
    if (!profile) {
      this.vault = previous;
      throw new Error('Could not verify API key against nhentai.net/api/v2/user.');
    }

    await this.saveVault();
    this.user = profile;
    this.emitState();
    return this.getState();
  }

  async logout(): Promise<AuthState> {
    await this.vaultLoaded;
    this.vault = { method: 'none' };
    this.user = null;
    this.accountBlacklistIds = [];
    try {
      await fsp.rm(this.vaultFile, { force: true });
    } catch {
      // Already absent.
    }
    this.emitState();
    return this.getState();
  }

  // ── Cloudflare ──────────────────────────────────────────────────────────

  /**
   * Open a focused window where the user can complete a Cloudflare challenge
   * manually, then close it automatically once the session is cleared.
   *
   * The window polls a lightweight endpoint through the shared session; when
   * that call succeeds the clearance cookie is in place and there is nothing
   * left for the user to do. Closing the window early resolves with whatever
   * state was reached rather than hanging.
   */
  async openCloudflareVerifyWindow(parent: BrowserWindow | null): Promise<{ verified: boolean }> {
    const sess = this.getSession();
    this.shield?.attachToSession(sess);

    return new Promise((resolve) => {
      const win = new BrowserWindow({
        width: 580,
        height: 680,
        parent: parent ?? undefined,
        modal: Boolean(parent),
        title: 'Cloudflare Verification — NH Reader',
        icon: this.appIcon,
        autoHideMenuBar: true,
        backgroundColor: '#0A0B12',
        webPreferences: {
          session: sess,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });

      let settled = false;
      const finish = (verified: boolean) => {
        if (settled) return;
        settled = true;
        clearInterval(timer);
        resolve({ verified });
      };

      // No popups from the challenge page.
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

      const timer = setInterval(() => {
        if (settled || win.isDestroyed()) return;
        void sess
          .fetch('https://nhentai.net/api/v2/cdn', { headers: { Accept: 'application/json' } })
          .then((res) => {
            if (!res.ok) return;
            this.cloudflareRequired = false;
            this.emitState();
            finish(true);
            if (!win.isDestroyed()) win.close();
          })
          .catch(() => {
            // Still mid-challenge — keep polling.
          });
      }, 1500);

      win.on('closed', () => {
        clearInterval(timer);
        // Closing the window is not failure if the clearance already landed.
        finish(!this.cloudflareRequired);
      });

      void win.loadURL('https://nhentai.net/');
    });
  }
}

/**
 * Compile-time proof that `AuthService` satisfies the `AuthProvider` contract
 * the API client depends on. Type-level only — zero runtime cost — and if the
 * two ever drift apart the project stops compiling rather than failing later
 * with a missing method. Exported so it is never flagged as unused.
 */
type Assert<T extends true> = T;
export type AuthServiceSatisfiesAuthProvider = Assert<AuthService extends AuthProvider ? true : false>;

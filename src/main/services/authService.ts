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
import fs from 'node:fs';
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

  constructor(options: AuthServiceOptions) {
    this.vaultFile = options.vaultFile;
    this.shield = options.shield;
    this.appIcon = options.appIcon;
    this.onStateChanged = options.onStateChanged;
    this.loadVault();
  }

  /** The persistent session carrying cookies and Cloudflare clearance. */
  getSession(): Electron.Session {
    return session.fromPartition(NH_PARTITION);
  }

  // ── Credential vault ────────────────────────────────────────────────────

  private loadVault(): void {
    try {
      if (!fs.existsSync(this.vaultFile)) return;

      const parsed = JSON.parse(fs.readFileSync(this.vaultFile, 'utf8')) as EncryptedVaultFile;
      const rawJson =
        parsed.encrypted && safeStorage.isEncryptionAvailable()
          ? safeStorage.decryptString(Buffer.from(parsed.data, 'base64'))
          : Buffer.from(parsed.data, 'base64').toString('utf8');

      const candidate = JSON.parse(rawJson) as Partial<VaultPayload>;
      this.vault =
        candidate.method === 'apikey' && candidate.apiKey
          ? { method: 'apikey', apiKey: candidate.apiKey }
          : { method: 'none' };
    } catch {
      // Missing or unreadable vault — start signed out rather than crash.
      this.vault = { method: 'none' };
    }
  }

  /**
   * Persist the vault. Awaited by callers so a login is on disk before it is
   * reported as successful — a fire-and-forget write here would let a quit
   * immediately after login silently discard the credentials.
   */
  private async saveVault(): Promise<void> {
    const json = JSON.stringify(this.vault);
    const usingEncryption = safeStorage.isEncryptionAvailable();
    const payload: EncryptedVaultFile = usingEncryption
      ? { encrypted: true, data: safeStorage.encryptString(json).toString('base64') }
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

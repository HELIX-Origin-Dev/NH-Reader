import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

vi.mock('electron', async () => {
  const { createElectronMock } = await import('../../../helpers/electronMock');
  return createElectronMock();
});

import { AuthService, NH_PARTITION } from '../../../../src/main/services/authService';
import type { AuthProvider } from '../../../../src/main/services/nhentaiClient';
import { electronMock, resetElectronMock } from '../../../helpers/electronMock';
import { makeTempDirTracker } from '../../../helpers/tempDir';
import type { AuthState, NhUserProfile } from '../../../../src/shared/types';

const PROFILE: NhUserProfile = { id: 42, username: 'tester', slug: 'tester' };

function makeService(vaultFile: string, onStateChanged?: (state: AuthState) => void) {
  return new AuthService({ vaultFile, onStateChanged });
}

/** True when the stored file contains the key in readable form. */
function vaultIsPlaintext(vaultFile: string): boolean {
  return fs.readFileSync(vaultFile, 'utf8').includes('test-api-key');
}

describe('AuthService', () => {
  const dirs = makeTempDirTracker('nh-auth-');

  let vaultFile: string;

  beforeEach(() => {
    resetElectronMock();
    vaultFile = path.join(dirs.create().path, 'vault.json');
  });

  afterEach(() => {
    dirs.cleanupAll();
  });

  // ── Contract ────────────────────────────────────────────────────────────

  it('satisfies the AuthProvider contract the API client depends on', () => {
    // The type annotation is the assertion: this fails to compile if the
    // service ever drifts from what the client requires.
    const provider: AuthProvider = makeService(vaultFile);
    expect(typeof provider.getSession).toBe('function');
    expect(typeof provider.getAuthorizationHeader).toBe('function');
  });

  it('uses the dedicated session partition', () => {
    expect(makeService(vaultFile).getSession().partition).toBe(NH_PARTITION);
  });

  // ── Login ───────────────────────────────────────────────────────────────

  it('starts signed out when no vault exists', () => {
    const state = makeService(vaultFile).getState();
    expect(state.isAuthenticated).toBe(false);
    expect(state.method).toBe('none');
    expect(state.user).toBeNull();
  });

  it('authenticates and persists a valid API key', async () => {
    const service = makeService(vaultFile);
    const state = await service.loginWithApiKey('test-api-key', async () => PROFILE);

    expect(state.isAuthenticated).toBe(true);
    expect(state.method).toBe('apikey');
    expect(state.user).toEqual(PROFILE);
    expect(fs.existsSync(vaultFile)).toBe(true);
  });

  it('strips a "Key " prefix the user may have pasted', async () => {
    const service = makeService(vaultFile);
    await service.loginWithApiKey('Key test-api-key', async () => PROFILE);

    expect(service.getAuthorizationHeader()).toBe('Key test-api-key');
  });

  it('rejects an empty key without touching the vault', async () => {
    const service = makeService(vaultFile);

    await expect(service.loginWithApiKey('   ', async () => PROFILE)).rejects.toThrow(
      'API key cannot be empty'
    );
    expect(service.getAuthorizationHeader()).toBeNull();
    expect(fs.existsSync(vaultFile)).toBe(false);
  });

  it('restores the previous credentials when verification fails', async () => {
    const service = makeService(vaultFile);
    await service.loginWithApiKey('test-api-key', async () => PROFILE);

    // A second login with a bad key must not destroy the working one.
    await expect(
      service.loginWithApiKey('bad-key', async () => null)
    ).rejects.toThrow('Could not verify API key');

    expect(service.getAuthorizationHeader()).toBe('Key test-api-key');
  });

  it('formats the Authorization header as "Key <key>"', async () => {
    const service = makeService(vaultFile);
    await service.loginWithApiKey('test-api-key', async () => PROFILE);
    expect(service.getAuthorizationHeader()).toBe('Key test-api-key');
  });

  it('returns no Authorization header when signed out', async () => {
    const service = makeService(vaultFile);
    await service.init();
    expect(service.getAuthorizationHeader()).toBeNull();
  });

  // ── Credential storage ──────────────────────────────────────────────────

  it('does not store the key in plaintext when encryption is available', async () => {
    electronMock.encryptionAvailable = true;
    const service = makeService(vaultFile);
    await service.loginWithApiKey('test-api-key', async () => PROFILE);

    expect(vaultIsPlaintext(vaultFile)).toBe(false);
    expect(JSON.parse(fs.readFileSync(vaultFile, 'utf8')).encrypted).toBe(true);
  });

  it('records that the vault is unencrypted when the OS offers no encryption', async () => {
    electronMock.encryptionAvailable = false;
    const service = makeService(vaultFile);
    await service.loginWithApiKey('test-api-key', async () => PROFILE);

    const stored = JSON.parse(fs.readFileSync(vaultFile, 'utf8'));
    expect(stored.encrypted).toBe(false);
  });

  it('round-trips the key through the encrypted vault', async () => {
    const first = makeService(vaultFile);
    await first.loginWithApiKey('test-api-key', async () => PROFILE);

    const second = makeService(vaultFile);
    await second.init();
    expect(second.getAuthorizationHeader()).toBe('Key test-api-key');
  });

  it('round-trips the key through an unencrypted vault', async () => {
    electronMock.encryptionAvailable = false;
    const first = makeService(vaultFile);
    await first.loginWithApiKey('test-api-key', async () => PROFILE);

    electronMock.encryptionAvailable = false;
    const second = makeService(vaultFile);
    await second.init();
    expect(second.getAuthorizationHeader()).toBe('Key test-api-key');
  });

  it('survives a shouldReEncrypt rotation hint during load', async () => {
    const first = makeService(vaultFile);
    await first.loginWithApiKey('test-api-key', async () => PROFILE);

    electronMock.decryptReEncryptTimes = 1;
    const second = makeService(vaultFile);
    await second.init();
    expect(second.getAuthorizationHeader()).toBe('Key test-api-key');
  });

  it('never overwrites an unreadable vault with the empty in-memory one', async () => {
    const first = makeService(vaultFile);
    await first.loginWithApiKey('test-api-key', async () => PROFILE);
    const pristine = fs.readFileSync(vaultFile, 'utf8');

    // Decrypt now fails (e.g. keychain rotation) — load falls back to
    // signed-out, but the file itself must survive untouched.
    electronMock.decryptThrows = true;
    const second = makeService(vaultFile);
    await second.init();
    expect(second.getAuthorizationHeader()).toBeNull();

    await expect(
      second.loginWithApiKey('bad-key', async () => null)
    ).rejects.toThrow('Could not verify API key');
    expect(fs.readFileSync(vaultFile, 'utf8')).toBe(pristine);

    // A successful login with a working decrypt path may replace it.
    electronMock.decryptThrows = false;
    await second.loginWithApiKey('fresh-key', async () => PROFILE);
    expect(second.getAuthorizationHeader()).toBe('Key fresh-key');
    expect(fs.readFileSync(vaultFile, 'utf8')).not.toBe(pristine);
  });

  it('starts signed out when the vault file is corrupt', async () => {
    fs.writeFileSync(vaultFile, '{ not json', 'utf8');
    const service = makeService(vaultFile);
    await service.init();
    expect(service.getState().isAuthenticated).toBe(false);
  });

  it('ignores a vault that does not hold an api key', async () => {
    fs.writeFileSync(
      vaultFile,
      JSON.stringify({ encrypted: false, data: Buffer.from('{"method":"none"}').toString('base64') }),
      'utf8'
    );
    const service = makeService(vaultFile);
    await service.init();
    expect(service.getAuthorizationHeader()).toBeNull();
  });

  // ── Logout ──────────────────────────────────────────────────────────────

  it('clears credentials and removes the vault file on logout', async () => {
    const service = makeService(vaultFile);
    await service.loginWithApiKey('test-api-key', async () => PROFILE);

    const state = await service.logout();

    expect(state.isAuthenticated).toBe(false);
    expect(state.user).toBeNull();
    expect(service.getAuthorizationHeader()).toBeNull();
    expect(fs.existsSync(vaultFile)).toBe(false);
  });

  it('clears the account blacklist on logout', async () => {
    const service = makeService(vaultFile);
    await service.loginWithApiKey('test-api-key', async () => PROFILE);
    service.setAccountBlacklistIds([1, 2]);

    await service.logout();

    expect(service.getState().accountBlacklistIds).toEqual([]);
  });

  // ── State ───────────────────────────────────────────────────────────────

  it('de-duplicates and drops non-positive blacklist ids', () => {
    const service = makeService(vaultFile);
    service.setAccountBlacklistIds([5, 5, 0, -3, 7, 'x' as unknown as number]);

    expect(service.getState().accountBlacklistIds).toEqual([5, 7]);
  });

  it('returns a defensive copy of the blacklist so callers cannot mutate state', () => {
    const service = makeService(vaultFile);
    service.setAccountBlacklistIds([1]);

    const first = service.getState().accountBlacklistIds;
    first.push(999);

    expect(service.getState().accountBlacklistIds).toEqual([1]);
  });

  it('notifies on state changes only when the value actually changes', () => {
    const calls: AuthState[] = [];
    const service = makeService(vaultFile, (state) => {
      calls.push(state);
    });

    service.setCloudflareRequired(true);
    service.setCloudflareRequired(true); // no-op
    service.setCloudflareRequired(false);

    expect(calls).toHaveLength(2);
  });

  it('reflects the Cloudflare flag in auth state', () => {
    const service = makeService(vaultFile);
    expect(service.getState().cloudflareRequired).toBe(false);

    service.setCloudflareRequired(true);
    expect(service.getState().cloudflareRequired).toBe(true);
  });

  // ── Cloudflare verification window ──────────────────────────────────────

  it('resolves verified and closes the window once the session clears', async () => {
    electronMock.sessionFetch = async () =>
      new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });

    const service = makeService(vaultFile);
    const result = await service.openCloudflareVerifyWindow(null);

    expect(result.verified).toBe(true);
    expect(service.getState().cloudflareRequired).toBe(false);
    expect(electronMock.windows[0].loadedUrl).toBe('https://nhentai.net/');
  });

  it('resolves unverified when the user closes the window mid-challenge', async () => {
    electronMock.sessionFetch = async () => new Response('', { status: 403 });
    const service = makeService(vaultFile);
    service.setCloudflareRequired(true);

    const pending = service.openCloudflareVerifyWindow(null);
    // Simulate the user giving up before clearance lands.
    electronMock.windows[0].close();

    await expect(pending).resolves.toEqual({ verified: false });
  });

  it('denies popup windows opened from the challenge page', async () => {
    electronMock.sessionFetch = async () => new Response('', { status: 403 });
    const service = makeService(vaultFile);

    const pending = service.openCloudflareVerifyWindow(null);
    electronMock.windows[0].close();
    await pending;

    const handler = electronMock.windows[0].webContents.setWindowOpenHandler;
    expect(handler()).toEqual({ action: 'deny' });
  });
});

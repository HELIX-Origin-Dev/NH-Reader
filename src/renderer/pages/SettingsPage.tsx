import { useCallback, useEffect, useState } from 'react';
import { SUPPORTED_LOCALES } from '@shared/types';
import type {
  AdShieldStats,
  AppInfo,
  AppSettings,
  AuthState,
  ReaderMode,
  ReaderFit,
  ReadingDirection,
} from '@shared/types';
import { effectiveBlacklistIds } from '@shared/filterEngine';
import { DownloadQueueDrawer } from '../components/DownloadQueueDrawer';
import { BlacklistWindow } from './BlacklistWindow';
import { FiltersWindow } from './FiltersWindow';
import { useI18n } from '../i18n/I18nProvider';
import { localeLabel, type MessageKey } from '../i18n';
import { syncAccount } from '../app/accountSync';
import { CommaListField, NumberField, Panel, Row } from './formAtoms';
import styles from './settings.module.scss';

/**
 * Settings — account, reader, downloads, privacy/PIN, plus the entry
 * panels for the filters/blacklist/queue child windows.
 *
 * Every control writes through the settings bridge and reports the full new
 * state upward; there is no local mirror of persisted values.
 */
interface SettingsPageProps {
  info: AppInfo | null;
  settings: AppSettings | null;
  onSettings: (next: AppSettings) => void;
  onQuit: () => void;
  /** Deep link `#/settings?filters=1` — open the filters child window on arrival. */
  openFiltersWindow?: boolean;
}

const MODE_KEYS: Record<ReaderMode, MessageKey> = {
  single: 'settings.reader.modeSingle',
  double: 'settings.reader.modeDouble',
  webtoon: 'settings.reader.modeWebtoon',
};

const FIT_KEYS: Record<ReaderFit, MessageKey> = {
  width: 'settings.reader.fitWidth',
  height: 'settings.reader.fitHeight',
  original: 'settings.reader.fitOriginal',
};

const BACKGROUND_KEYS = {
  obsidian: 'settings.reader.bgObsidian',
  slate: 'settings.reader.bgSlate',
  black: 'settings.reader.bgBlack',
} as const;

export function SettingsPage({
  info,
  settings,
  onSettings,
  onQuit,
  openFiltersWindow = false,
}: SettingsPageProps) {
  const { t } = useI18n();

  const patch = useCallback(
    (partial: Partial<AppSettings>) => {
      if (!settings) return;
      void window.desktop?.settings.update(partial).then(onSettings);
    },
    [settings, onSettings]
  );

  const [queueOpen, setQueueOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);

  // Deep link (#/settings?filters=1, e.g. Discover's Manage-filters
  // banner): open the filters child window on arrival.
  useEffect(() => {
    if (openFiltersWindow) setFiltersOpen(true);
  }, [openFiltersWindow]);

  // Live AdShield stats for the Privacy toggle status (the persisted
  // on/off itself lives in settings and is applied by main).
  const [adshield, setAdshield] = useState<AdShieldStats | null>(null);
  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    let cancelled = false;
    void desktop.adshield.getStats().then((stats) => {
      if (!cancelled) setAdshield(stats);
    });
    const off = desktop.on.adshieldUpdated(setAdshield);
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  if (!settings) {
    return (
      <section className={styles.page}>
        <h1 className={styles.pageTitle}>{t('settings.title')}</h1>
      </section>
    );
  }

  const { reader } = settings;

  // Debug-logging toggle operates on this mode's own log-level key
  // only, so dev and production settings never override each other.
  const isAndroid = info?.platform === 'android';
  const packaged = info?.isPackaged ?? false;
  const modeLogLevel = packaged ? settings.prodLogLevel : settings.devLogLevel;

  return (
    <section className={styles.page}>
      <h1 className={styles.pageTitle}>{t('settings.title')}</h1>

      <div className={styles.cardGrid}>
      {/* ── Language & about ─────────────────────────────────────────── */}
      <Panel title={t('settings.language')}>
        <Row label={t('settings.language')}>
          <select
            className={styles.select}
            value={settings.locale}
            onChange={(event) => patch({ locale: event.target.value as AppSettings['locale'] })}
          >
            {SUPPORTED_LOCALES.map((locale) => (
              <option key={locale} value={locale}>
                {localeLabel(locale)}
              </option>
            ))}
          </select>
        </Row>
        <Row label={t('settings.appearance.title')}>
          <select
            className={styles.select}
            data-testid="theme-select"
            value={settings.colorScheme}
            onChange={(event) =>
              patch({ colorScheme: event.target.value as AppSettings['colorScheme'] })
            }
          >
            <option value="dark">{t('settings.appearance.dark')}</option>
            <option value="light">{t('settings.appearance.light')}</option>
            <option value="system">{t('settings.appearance.system')}</option>
          </select>
        </Row>
        <Row label={t('settings.version')}>
          <span className={styles.plain}>{info?.version ?? '—'}</span>
        </Row>
        <Row label={t('settings.platform')}>
          <span className={styles.plain}>{info?.platform ?? '—'}</span>
        </Row>
        <button type="button" className={styles.secondaryButton} onClick={onQuit}>
          {t('settings.quit')}
        </button>
      </Panel>

      {/* ── Account ─────────────────────────────────────────────────── */}
      <AuthPanel settings={settings} onSettings={onSettings} />

      {/* ── Reader ──────────────────────────────────────────────────── */}
      <Panel title={t('settings.reader.title')}>
        <Row label={t('settings.reader.mode')}>
          <select
            className={styles.select}
            value={reader.mode}
            onChange={(event) =>
              patch({ reader: { ...reader, mode: event.target.value as ReaderMode } })
            }
          >
            {(Object.keys(MODE_KEYS) as ReaderMode[]).map((value) => (
              <option key={value} value={value}>
                {t(MODE_KEYS[value])}
              </option>
            ))}
          </select>
        </Row>
        <Row label={t('settings.reader.direction')}>
          <select
            className={styles.select}
            value={reader.direction}
            onChange={(event) =>
              patch({
                reader: { ...reader, direction: event.target.value as ReadingDirection },
              })
            }
          >
            <option value="ltr">{t('settings.reader.directionLtr')}</option>
            <option value="rtl">{t('settings.reader.directionRtl')}</option>
          </select>
        </Row>
        <Row label={t('settings.reader.fit')}>
          <select
            className={styles.select}
            value={reader.fit}
            onChange={(event) =>
              patch({ reader: { ...reader, fit: event.target.value as ReaderFit } })
            }
          >
            {(Object.keys(FIT_KEYS) as ReaderFit[]).map((value) => (
              <option key={value} value={value}>
                {t(FIT_KEYS[value])}
              </option>
            ))}
          </select>
        </Row>
        <Row label={t('settings.reader.background')}>
          <select
            className={styles.select}
            value={reader.backgroundColor}
            onChange={(event) =>
              patch({
                reader: {
                  ...reader,
                  backgroundColor: event.target.value as typeof reader.backgroundColor,
                },
              })
            }
          >
            {(Object.keys(BACKGROUND_KEYS) as Array<keyof typeof BACKGROUND_KEYS>).map((value) => (
              <option key={value} value={value}>
                {t(BACKGROUND_KEYS[value])}
              </option>
            ))}
          </select>
        </Row>
        <Row label={t('settings.reader.preload')}>
          <NumberField
            value={reader.preloadPages}
            min={0}
            onCommit={(preloadPages) => patch({ reader: { ...reader, preloadPages } })}
          />
        </Row>
        <Row label="">
          <label className={styles.checkLabel}>
            <input
              type="checkbox"
              checked={reader.showPageNumbers}
              onChange={(event) =>
                patch({ reader: { ...reader, showPageNumbers: event.target.checked } })
              }
            />
            {t('settings.reader.pageNumbers')}
          </label>
        </Row>
      </Panel>

      {/* ── Downloads ───────────────────────────────────────────────── */}
      <Panel title={t('settings.downloads.title')}>
        <Row label={t('settings.downloads.format')}>
          <select
            className={styles.select}
            value={settings.downloadFormat}
            onChange={(event) =>
              patch({ downloadFormat: event.target.value as AppSettings['downloadFormat'] })
            }
          >
            <option value="folder">{t('settings.downloads.formatFolder')}</option>
            <option value="cbz">{t('settings.downloads.formatCbz')}</option>
          </select>
        </Row>
        {!isAndroid ? (
          <Row label={t('settings.downloads.dir')}>
            <span className={styles.plain}>{settings.downloadDir || '—'}</span>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => {
                void window.desktop?.settings.pickDownloadDir().then((downloadDir) => {
                  if (downloadDir) patch({ downloadDir });
                });
              }}
            >
              {t('settings.downloads.choose')}
            </button>
          </Row>
        ) : null}
        <Row label={t('settings.downloads.concurrency')}>
          <NumberField
            value={settings.downloadQueue.maxConcurrency}
            min={1}
            onCommit={(maxConcurrency) =>
              patch({ downloadQueue: { ...settings.downloadQueue, maxConcurrency } })
            }
          />
        </Row>
        <Row label={t('settings.downloads.throttle')}>
          <NumberField
            value={settings.downloadQueue.throttleKbps}
            min={0}
            onCommit={(throttleKbps) =>
              patch({ downloadQueue: { ...settings.downloadQueue, throttleKbps } })
            }
          />
        </Row>
        <Row label={t('settings.downloads.retries')}>
          <NumberField
            value={settings.downloadQueue.maxRetries}
            min={0}
            onCommit={(maxRetries) =>
              patch({ downloadQueue: { ...settings.downloadQueue, maxRetries } })
            }
          />
        </Row>
        <Row label={t('settings.downloads.retryDelay')}>
          <NumberField
            value={settings.downloadQueue.retryBaseDelaySec}
            min={0}
            onCommit={(retryBaseDelaySec) =>
              patch({ downloadQueue: { ...settings.downloadQueue, retryBaseDelaySec } })
            }
          />
        </Row>
        <Row label="">
          <button
            type="button"
            className={styles.secondaryButton}
            data-testid="settings-queue-open"
            onClick={() => setQueueOpen(true)}
          >
            {t('queue.title')}…
          </button>
        </Row>
      </Panel>

      {/* ── Privacy ─────────────────────────────────────────────────── */}
      <Panel title={t('settings.privacy.title')}>
        {!isAndroid ? (
          <Row label={t('settings.privacy.adshield')}>
            <label className={styles.checkLabel}>
              <input
                type="checkbox"
                data-testid="adshield-toggle"
                checked={settings.adshieldEnabled}
                onChange={(event) => patch({ adshieldEnabled: event.target.checked })}
              />
              {t('settings.privacy.adshield')}
            </label>
            <span className={styles.plain} data-testid="adshield-status">
              {!settings.adshieldEnabled
                ? t('settings.privacy.adshieldDisabled')
                : adshield?.working
                  ? t('settings.privacy.adshieldWorking')
                  : t('settings.privacy.adshieldNotWorking')}
            </span>
          </Row>
        ) : null}
        <Row label="">
          <label className={styles.checkLabel}>
            <input
              type="checkbox"
              data-testid="sfw-blur-toggle"
              checked={settings.sfwBlur}
              onChange={(event) => patch({ sfwBlur: event.target.checked })}
            />
            {t('settings.privacy.sfwBlur')}
          </label>
        </Row>
        {!isAndroid ? (
          <>
            <Row label={t('settings.privacy.bossKey')}>
              <CommaListField
                values={settings.bossKey ? [settings.bossKey] : []}
                onCommit={(values) => patch({ bossKey: values[0] ?? '' })}
              />
            </Row>
            <Row label="">
              <label className={styles.checkLabel}>
                <input
                  type="checkbox"
                  data-testid="deep-links-toggle"
                  checked={settings.registerDeepLinks}
                  onChange={(event) => patch({ registerDeepLinks: event.target.checked })}
                />
                {t('settings.privacy.deepLinks')}
              </label>
            </Row>
            <Row label="">
              <label className={styles.checkLabel}>
                <input
                  type="checkbox"
                  data-testid="log-toggle"
                  checked={modeLogLevel === 'debug'}
                  onChange={(event) =>
                    // On bypasses this mode's default with debug logging; off
                    // restores this mode's default (dev: info, production:
                    // null). Only this mode's key is written.
                    patch(
                      event.target.checked
                        ? packaged
                          ? { prodLogLevel: 'debug' }
                          : { devLogLevel: 'debug' }
                        : packaged
                          ? { prodLogLevel: null }
                          : { devLogLevel: 'info' }
                    )
                  }
                />
                {t('settings.privacy.debugLogging')}
              </label>
            </Row>
          </>
        ) : null}
        <PinPanel />
      </Panel>

      {/* ── Filters (managed here; opens in its own child window) ───── */}
      <Panel title={t('settings.filters.title')}>
        <p className={styles.hint}>{t('settings.filters.entryHint')}</p>
        <button
          type="button"
          className={styles.secondaryButton}
          data-testid="settings-filters-open"
          onClick={() => setFiltersOpen(true)}
        >
          {t('settings.filters.manage')}
        </button>
      </Panel>

      {/* ── Blacklist (managed here; opens in its own child window) ──── */}
      <BlacklistSettingPanel settings={settings} onSettings={onSettings} />
      </div>

      <DownloadQueueDrawer
        open={queueOpen}
        onClose={() => setQueueOpen(false)}
        settings={settings}
        onSettings={onSettings}
      />

      {filtersOpen ? (
        <FiltersWindow
          settings={settings}
          onSettings={onSettings}
          onClose={() => setFiltersOpen(false)}
        />
      ) : null}
    </section>
  );
}

// ── Blacklist ─────────────────────────────────────────────────────────────

/**
 * Blacklist management lives in Settings (the Filters page is tags/
 * filters only). This panel is just the entry point — count + Manage
 * button — the actual toggling happens in the blacklist child window
 * so neither page is cluttered by the tag lists.
 */
function BlacklistSettingPanel({
  settings,
  onSettings,
}: {
  settings: AppSettings;
  onSettings: (next: AppSettings) => void;
}) {
  const { t } = useI18n();
  const [accountIds, setAccountIds] = useState<number[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    let cancelled = false;
    void desktop.auth.getState().then((state) => {
      if (!cancelled) setAccountIds(state.accountBlacklistIds);
    });
    const off = desktop.on.authChanged((state) => setAccountIds(state.accountBlacklistIds));
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  const count = effectiveBlacklistIds(settings.filters, accountIds).length;

  return (
    <Panel title={t('settings.blacklist.title')}>
      <p className={styles.hint} data-testid="blacklist-count">
        {t('settings.blacklist.count', { count })}
      </p>
      <p className={styles.hint}>{t('settings.blacklist.entryHint')}</p>
      <button
        type="button"
        className={styles.secondaryButton}
        data-testid="blacklist-open"
        onClick={() => setOpen(true)}
      >
        {t('settings.blacklist.manage')}
      </button>
      {open ? (
        <BlacklistWindow
          filters={settings.filters}
          accountBlacklistIds={accountIds}
          onToggle={(filters) =>
            void window.desktop?.settings.update({ filters }).then(onSettings)
          }
          onClose={() => setOpen(false)}
        />
      ) : null}
    </Panel>
  );
}

// ── Account (nhentai API key) ─────────────────────────────────────────────

/**
 * Sign-in with an nhentai account API key. The key is verified against the
 * API by the main process before it is stored (encrypted via safeStorage);
 * a failed verification leaves any previous sign-in untouched. State arrives
 * via `auth.getState()` plus live `authChanged` pushes (login/logout happen
 * here, but Cloudflare verification and blacklist sync also change it).
 */
function AuthPanel({
  settings,
  onSettings,
}: {
  settings: AppSettings;
  onSettings: (next: AppSettings) => void;
}) {
  const { t } = useI18n();
  const [state, setState] = useState<AuthState | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<MessageKey | null>(null);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);
  const [cfMessageKey, setCfMessageKey] = useState<MessageKey | null>(null);

  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    let cancelled = false;
    void desktop.auth.getState().then((next) => {
      if (!cancelled) setState(next);
    });
    const off = desktop.on.authChanged(setState);
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  const refresh = useCallback(async () => {
    const desktop = window.desktop;
    if (!desktop) return;
    setState(await desktop.auth.getState());
  }, []);

  const login = useCallback(async () => {
    const desktop = window.desktop;
    const clean = apiKey.trim();
    if (!desktop || !clean || busy) return;
    setBusy(true);
    setErrorKey(null);
    try {
      setState(await desktop.auth.loginWithApiKey(clean));
      setApiKey('');
    } catch {
      setErrorKey('settings.auth.loginFailed');
      await refresh();
    } finally {
      setBusy(false);
    }
  }, [apiKey, busy, refresh]);

  const logout = useCallback(async () => {
    const desktop = window.desktop;
    if (!desktop || busy) return;
    setBusy(true);
    setErrorKey(null);
    try {
      setState(await desktop.auth.logout());
      setApiKey('');
    } catch {
      setErrorKey('settings.auth.actionFailed');
    } finally {
      setBusy(false);
    }
  }, [busy]);

  // Global two-way sync (filters + favourites). Local changes stay local
  // until this runs — no account API traffic during ordinary app use.
  const syncAccountNow = useCallback(async () => {
    const desktop = window.desktop;
    if (!desktop || busy) return;
    setBusy(true);
    setErrorKey(null);
    setSyncStatus(null);
    try {
      const result = await syncAccount(desktop, settings.filters);
      onSettings(await desktop.settings.update({ filters: result.filters }));
      setSyncStatus(t('account.syncDone', { count: result.accountTagCount }));
      await refresh();
    } catch {
      setErrorKey('settings.auth.actionFailed');
    } finally {
      setBusy(false);
    }
  }, [busy, refresh, settings.filters, onSettings, t]);

  const verifyCloudflare = useCallback(async () => {
    const desktop = window.desktop;
    if (!desktop || busy) return;
    setBusy(true);
    setErrorKey(null);
    setCfMessageKey(null);
    try {
      await desktop.auth.openCloudflareVerify();
      const after = await desktop.auth.getState();
      setState(after);
      if (!after.cloudflareRequired) setCfMessageKey('settings.auth.cloudflareOk');
    } catch {
      setErrorKey('settings.auth.actionFailed');
    } finally {
      setBusy(false);
    }
  }, [busy]);

  const signedIn = Boolean(state?.isAuthenticated && state.user);

  return (
    <Panel title={t('settings.auth.title')}>
      <Row label={t('settings.auth.title')}>
        <span className={styles.plain}>
          {signedIn && state?.user
            ? t('settings.auth.signedInAs', { user: state.user.username })
            : t('settings.auth.signedOut')}
        </span>
      </Row>

      {signedIn ? (
        <>
          <Row label="">
            <span className={styles.plain}>
              {t('settings.auth.blacklistCount', { count: state?.accountBlacklistIds.length ?? 0 })}
            </span>
            <button
              type="button"
              data-testid="account-sync"
              className={styles.secondaryButton}
              disabled={busy}
              onClick={() => void syncAccountNow()}
            >
              {t('account.syncNow')}
            </button>
            {syncStatus ? (
              <span data-testid="account-sync-status" className={styles.plain}>
                {syncStatus}
              </span>
            ) : null}
            <button
              type="button"
              className={styles.secondaryButton}
              disabled={busy}
              onClick={() => void logout()}
            >
              {t('settings.auth.logout')}
            </button>
          </Row>
        </>
      ) : (
        <>
          <Row label={t('settings.auth.apiKey')}>
            <input
              className={styles.input}
              type="password"
              value={apiKey}
              placeholder={t('settings.auth.apiKeyPlaceholder')}
              autoComplete="off"
              onChange={(event) => setApiKey(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void login();
              }}
            />
          </Row>
          <Row label="">
            <button
              type="button"
              className={styles.secondaryButton}
              disabled={busy || !apiKey.trim()}
              onClick={() => void login()}
            >
              {busy ? t('settings.auth.loggingIn') : t('settings.auth.login')}
            </button>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => void window.desktop?.auth.openApiKeysPage()}
            >
              {t('settings.auth.getKey')}
            </button>
          </Row>
        </>
      )}

      {/* Always available: pre-verify before the site demands it. */}
      <Row label="">
        {state?.cloudflareRequired ? (
          <span className={styles.plain}>{t('settings.auth.cloudflareRequired')}</span>
        ) : null}
        <button
          type="button"
          className={styles.secondaryButton}
          data-testid="settings-cloudflare-verify"
          disabled={busy}
          onClick={() => void verifyCloudflare()}
        >
          {t('settings.auth.verifyCloudflare')}
        </button>
        {cfMessageKey ? (
          <span className={styles.plain} data-testid="settings-cloudflare-status">
            {t(cfMessageKey)}
          </span>
        ) : null}
      </Row>

      {errorKey ? <p className={styles.pinBad}>{t(errorKey)}</p> : null}
      <p className={styles.hint}>{t('settings.auth.hint')}</p>
    </Panel>
  );
}

// ── PIN ───────────────────────────────────────────────────────────────────

function PinPanel() {
  const { t } = useI18n();
  const [pin, setPin] = useState('');
  const [message, setMessage] = useState<{ key: MessageKey; ok: boolean } | null>(null);

  const run = (action: 'set' | 'verify' | 'clear') => {
    const desktop = window.desktop;
    if (!desktop) return;
    const value = pin.trim();
    if (action === 'clear') {
      void desktop.settings.clearPin().then((ok) => {
        setMessage({ key: ok ? 'settings.privacy.pinOk' : 'settings.privacy.pinBad', ok });
      });
      return;
    }
    if (!value) return;
    void desktop.settings[action === 'set' ? 'setPin' : 'verifyPin'](value).then((ok) => {
      setMessage({ key: ok ? 'settings.privacy.pinOk' : 'settings.privacy.pinBad', ok });
      if (action === 'set' && ok) setPin('');
    });
  };

  return (
    <div className={styles.pinRow}>
      <input
        className={styles.input}
        type="password"
        value={pin}
        placeholder={t('settings.privacy.pinPlaceholder')}
        onChange={(event) => setPin(event.target.value)}
      />
      <button type="button" className={styles.secondaryButton} onClick={() => run('set')}>
        {t('settings.privacy.setPin')}
      </button>
      <button type="button" className={styles.secondaryButton} onClick={() => run('verify')}>
        {t('settings.privacy.verifyPin')}
      </button>
      <button type="button" className={styles.secondaryButton} onClick={() => run('clear')}>
        {t('settings.privacy.clearPin')}
      </button>
      {message ? (
        <span className={message.ok ? styles.pinOk : styles.pinBad}>{t(message.key)}</span>
      ) : null}
    </div>
  );
}


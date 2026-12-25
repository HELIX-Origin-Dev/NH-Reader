import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { SUPPORTED_LOCALES } from '@shared/types';
import type {
  AppInfo,
  AppSettings,
  AuthState,
  CacheStats,
  ReaderMode,
  ReaderFit,
  ReadingDirection,
  NhTag,
  NhTagRef,
} from '@shared/types';
import { effectiveBlacklistIds, toggleBlacklistTag } from '@shared/filterEngine';
import { TagChip, TagSignButtons } from './TagChip';
import { FiltersPage } from './FiltersPage';
import { TagBrowser } from './TagBrowser';
import { useI18n } from '../i18n/I18nProvider';
import { localeLabel, type MessageKey } from '../i18n';
import { syncAccount } from '../app/accountSync';
import { navigate } from '../app/useRoute';
import {
  KEYBINDS,
  formatChord,
  matchKeybind,
  resolvedKeyboardChords,
  resolvedPadChords,
  type KeybindScope,
} from '../app/keybinds';
import { formatBytes } from '../app/formatBytes';
import { NumberField, Panel, Row } from './formAtoms';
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
}

const MODE_KEYS: Record<ReaderMode, MessageKey> = {
  single: 'settings.reader.modeSingle',
  double: 'settings.reader.modeDouble',
  webtoon: 'settings.reader.modeWebtoon',
};

/** True when (year, month, day) is 18+ today. Under-18 parts stay listed but disabled. */
function dobIsAdultDob(year: number, month: number, day: number): boolean {
  const now = new Date();
  let age = now.getFullYear() - year;
  const monthDiff = now.getMonth() + 1 - month;
  if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < day)) age -= 1;
  return age >= 18;
}

/** Cross-platform default boss-key accelerator (stored form). */
const DEFAULT_BOSS_KEY = 'CommandOrControl+Shift+H';

const FIT_KEYS: Record<ReaderFit, MessageKey> = {
  width: 'settings.reader.fitWidth',
  height: 'settings.reader.fitHeight',
  original: 'settings.reader.fitOriginal',
};

export function SettingsPage({
  info,
  settings,
  onSettings,
}: SettingsPageProps) {
  const { t } = useI18n();

  const patch = useCallback(
    (partial: Partial<AppSettings>) => {
      if (!settings) return;
      void window.desktop?.settings.update(partial).then(onSettings);
    },
    [settings, onSettings]
  );

  const [showKeybinds, setShowKeybinds] = useState(() => window.location.hash.includes('keybinds=1'));
  const [showFilters, setShowFilters] = useState(() => window.location.hash.includes('filters=1'));
  const [showBlacklist, setShowBlacklist] = useState(() => window.location.hash.includes('blacklist=1'));

  // Sub-page Escape = Back to the main Settings page.
  useEffect(() => {
    if (!showKeybinds && !showFilters && !showBlacklist) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setShowKeybinds(false);
      setShowFilters(false);
      setShowBlacklist(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showKeybinds, showFilters, showBlacklist]);
  const [downloadDirDraft, setDownloadDirDraft] = useState(settings?.downloadDir ?? '');
  useEffect(() => {
    setDownloadDirDraft(settings?.downloadDir ?? '');
  }, [settings?.downloadDir]);
  // Boss key: the stored default token is shown as GHOST TEXT (placeholder)
  // in this platform's variant only (Control… here, Command… on macOS)
  // instead of the raw cross-platform "CommandOrControl+…" value.
  const [bossKeyDraft, setBossKeyDraft] = useState(settings?.bossKey ?? '');
  useEffect(() => {
    setBossKeyDraft(settings?.bossKey ?? '');
  }, [settings?.bossKey]);
  const bossKeyGhost = DEFAULT_BOSS_KEY.replace(
    'CommandOrControl',
    info?.platform === 'darwin' ? 'Command' : 'Control'
  );
  const commitBossKey = () => {
    const v = bossKeyDraft.trim();
    patch({ bossKey: v || DEFAULT_BOSS_KEY });
  };
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [updateCheckStatus, setUpdateCheckStatus] = useState<string | null>(null);
  const [resetArmed, setResetArmed] = useState(false);
  const [cacheStatus, setCacheStatus] = useState('');
  useEffect(() => {
    void window.desktop?.api
      .getCacheStats()
      .then(setCacheStats)
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (!resetArmed) return;
    const timer = setTimeout(() => setResetArmed(false), 5000);
    return () => clearTimeout(timer);
  }, [resetArmed]);
  const refreshCache = async () => {
    if (!window.desktop) return;
    if (!resetArmed) {
      setResetArmed(true);
      return;
    }
    await window.desktop.api.refreshCache();
    // Refresh doubles as corrupted-cache recovery: it also wipes the
    // stored API key (signs out), forcing a clean re-sign-in.
    await window.desktop.auth.logout().catch(() => undefined);
    setResetArmed(false);
    setCacheStatus(t('settings.privacy.cacheRefreshDone'));
    const stats = await window.desktop.api.getCacheStats().catch(() => null);
    if (stats) setCacheStats(stats);
  };

  if (!settings) {
    return (
      <section className={styles.page}>
        <h1 className={styles.pageTitle}>{t('settings.title')}</h1>
      </section>
    );
  }

  // Keyboard shortcuts sub-page (its own view inside Settings, opened
  // from the Accessibility card): display-only built-in bindings.
  if (showKeybinds) {
    return (
      <section className={styles.page}>
        <h1 className={styles.pageTitle}>{t('keybinds.title')}</h1>
        <Row label="">
          <button
            type="button"
            className={styles.secondaryButton}
            data-testid="keybinds-back"
            onClick={() => setShowKeybinds(false)}
          >
            {t('keybinds.backToSettings')}
          </button>
        </Row>
        <div className={styles.sections}>
          <KeybindsPanel />
        </div>
      </section>
    );
  }

  // Filters sub-page (in-window page swap with Back, like gallery pages).
  if (showFilters) {
    return (
      <section className={styles.page}>
        <h1 className={styles.pageTitle}>{t('settings.filters.title')}</h1>
        <Row label="">
          <button
            type="button"
            className={styles.secondaryButton}
            data-testid="filters-back"
            onClick={() => setShowFilters(false)}
          >
            {t('keybinds.backToSettings')}
          </button>
        </Row>
        <FiltersPage settings={settings} onSettings={onSettings} embedded />
      </section>
    );
  }

  // Blacklist sub-page (search + unified list + full tag browser).
  if (showBlacklist) {
    return (
      <section className={styles.page}>
        <h1 className={styles.pageTitle}>{t('settings.blacklist.title')}</h1>
        <Row label="">
          <button
            type="button"
            className={styles.secondaryButton}
            data-testid="blacklist-back"
            onClick={() => setShowBlacklist(false)}
          >
            {t('keybinds.backToSettings')}
          </button>
        </Row>
        <div className={styles.sections}>
          <Panel title={t('settings.blacklist.title')} className={styles.spanFull}>
            <BlacklistSettingPanel settings={settings} onSettings={onSettings} />
          </Panel>
        </div>
      </section>
    );
  }

  const { reader } = settings;

  const isAndroid = info?.platform === 'android';
  // Settings masonry: ALL half-width cards dealt shortest-column-first
  // by content height — balanced columns, no dangling empty space,
  // never a 2x2 matching grid. Account stays full-width first below.
  const halfCards: { id: string; weight: number; node: ReactNode }[] = [
    { id: 'reader', weight: 6, node: (<>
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
    </>) },
    { id: 'downloads', weight: 8, node: (<>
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
              <input
                className={`${styles.input} ${styles.pathInput}`}
                data-testid="settings-download-dir"
                value={downloadDirDraft}
                spellCheck={false}
                onChange={(event) => setDownloadDirDraft(event.target.value)}
                onBlur={() => {
                  const next = downloadDirDraft.trim();
                  if (next && next !== settings.downloadDir) patch({ downloadDir: next });
                  else setDownloadDirDraft(settings.downloadDir);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                }}
              />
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
              className={`${styles.secondaryButton} ${styles.btnEnd}`}
              data-testid="settings-queue-open"
              onClick={() => navigate({ name: 'queue' })}
            >
              {t('queue.title')}…
            </button>
          </Row>
        </Panel>
    </>) },
    { id: 'privacy', weight: 4.5, node: (<>
        {/* ── Privacy ─────────────────────────────────────────────────── */}
        <Panel title={t('settings.privacy.title')}>
          {!isAndroid ? (
            <Row label={t('settings.privacy.bossKey')}>
              <input
                className={styles.input}
                type="text"
                data-testid="boss-key-input"
                value={bossKeyDraft === DEFAULT_BOSS_KEY ? '' : bossKeyDraft}
                placeholder={bossKeyGhost}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) =>
                  setBossKeyDraft(event.target.value === '' ? DEFAULT_BOSS_KEY : event.target.value)
                }
                onBlur={commitBossKey}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') commitBossKey();
                }}
              />
            </Row>
          ) : null}
          <PinPanel />
          {/* No debug-logging/DevTools toggle: the Electron main-process
              logger and DevTools window do not exist in the Tauri port
              (template DevTools is also disabled via options). */}
        </Panel>
    </>) },
    { id: 'accessibility', weight: 3, node: (<>
        {/* ── Accessibility ─────────────────────────────────────────── */}
        <Panel title={t('accessibility.title')}>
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
          <Row label={t('keybinds.title')}>
            <span className={styles.btnGroupEnd}>
              <button
                type="button"
                className={styles.secondaryButton}
                data-testid="accessibility-open-keybinds"
                onClick={() => setShowKeybinds(true)}
              >
                {t('accessibility.open')}
              </button>
            </span>
          </Row>
        </Panel>
    </>) },
    { id: 'filters', weight: 3, node: (<>
        {/* ── Filters & Blacklist sub-pages (buttons with +/− selectors) ── */}
        <Panel title={t('settings.filtersBlacklist.title')}>
          <Row label={t('settings.filters.title')}>
            <span className={styles.btnGroupEnd}>
              <button
                type="button"
                className={styles.secondaryButton}
                data-testid="settings-open-filters"
                onClick={() => setShowFilters(true)}
              >
                {t('accessibility.open')}
              </button>
            </span>
          </Row>
          <Row label={t('settings.blacklist.title')}>
            <span className={styles.btnGroupEnd}>
              <button
                type="button"
                className={styles.secondaryButton}
                data-testid="settings-open-blacklist"
                onClick={() => setShowBlacklist(true)}
              >
                {t('accessibility.open')}
              </button>
            </span>
          </Row>
        </Panel>
    </>) },
    { id: 'about', weight: 4, node: (<>
        {/* ── About ────────────────────────────────────────────────────── */}
        <Panel title={t('settings.about')}>
          <Row label={t('settings.version')}>
            <span className={styles.plain}>{info?.version ?? '—'}</span>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={async () => {
                setUpdateCheckStatus(t('update.checking'));
                const found = await window.desktop?.app.checkForUpdate().catch(() => null);
                setUpdateCheckStatus(
                  found ? t('update.available', { version: found.version }) : t('update.upToDate'),
                );
              }}
            >
              {t('update.check')}
            </button>
          </Row>
          {updateCheckStatus ? (
            <Row label="">
              <span className={styles.hint}>{updateCheckStatus}</span>
            </Row>
          ) : null}
          <Row label="">
            <label className={styles.checkLabel}>
              <input
                type="checkbox"
                data-testid="notifications-toggle"
                checked={settings.notificationsEnabled ?? false}
                onChange={(event) =>
                  void window.desktop?.settings
                    .update({ notificationsEnabled: event.target.checked })
                    .then(onSettings)
                }
              />
              {t('settings.notifications')}
            </label>
          </Row>
          <Row label={t('settings.platform')}>
            <span className={styles.plain}>{info?.platform ?? '—'}</span>
          </Row>
          {/* Cache maintenance lives in About (not Privacy): stats left,
              Refresh button at the right edge; the sign-out consequence
              is button tooltip text, not a trailing hint (user direction
              2026-12-20: hints that only explain an action belong in its
              tooltip; dynamic status (cacheStatus) stays visible). */}
          <Row label={t('settings.privacy.cache')}>
            <span className={styles.hint}>
              {cacheStats
                ? t('settings.privacy.cacheStats', { entries: cacheStats.entries, size: formatBytes(cacheStats.bytes) })
                : '—'}
            </span>{' '}
            {cacheStatus ? <span className={styles.hint}>{cacheStatus}</span> : null}
            <button
              type="button"
              className={`${styles.secondaryButton} ${styles.btnEnd}`}
              data-testid="settings-cache-refresh"
              title={t('settings.privacy.refreshCacheHint')}
              onClick={() => void refreshCache()}
            >
              {resetArmed ? t('settings.privacy.refreshCacheConfirm') : t('settings.privacy.refreshCache')}
            </button>
          </Row>
        </Panel>
    </>) },
  ];
  // Optimal partition (exhaustive over ≤6 cards): minimizes the
  // column-height difference so neither column dangles.
  const masonryColumns: { id: string; node: ReactNode }[][] = [[], []];
  {
    let bestMask = 0;
    let bestDiff = Infinity;
    const total = halfCards.reduce((sum, c) => sum + c.weight, 0);
    for (let mask = 0; mask < 1 << halfCards.length; mask++) {
      let sum = 0;
      for (let i = 0; i < halfCards.length; i++) if (mask & (1 << i)) sum += halfCards[i].weight;
      const diff = Math.abs(total - 2 * sum);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestMask = mask;
      }
    }
    halfCards.forEach((card, i) => {
      masonryColumns[bestMask & (1 << i) ? 1 : 0].push(card);
    });
  }


  // Half-width settings cards distributed into masonry columns by
  // content height (shortest column first): balanced columns with no
  // dangling empty space — never a 2x2 matching grid.
  return (
    <section className={styles.page}>
      <h1 className={styles.pageTitle}>{t('settings.title')}</h1>

      <div className={styles.sections}>
      {/* ── Account first, always (user direction 2026-12-23): login is
          the first item in Settings, never buried below other cards. */}
      <AuthPanel settings={settings} onSettings={onSettings} />

      <div className={styles.masonry}>
        {masonryColumns.map((col, ci) => (
          <div key={ci} className={styles.masonryCol}>
            {col.map((card) => (
              <Fragment key={card.id}>{card.node}</Fragment>
            ))}
          </div>
        ))}
      </div>


      {/* No appearance/theme section: colour scheme always follows the
          OS (settings.colorScheme stays 'system'; App.tsx resolves it via
          prefers-color-scheme) and the accent follows the system accent.
          Language lives in Accessibility (user direction 2026-12-23). */}

      </div>

    </section>
  );
}

// ── Blacklist ─────────────────────────────────────────────────────────────

/**
 * Blacklist management lives inline in Settings (user direction
 * 2026-12-20: search box, not a child window). The search uses the
 * same in-line ghost autocomplete as tag search (org standard): the
 * completion renders as ghost text inside the input — Tab/tap/Enter
 * accepts the highlighted tag and blacklists it, arrows cycle, Esc
 * dismisses. Below it, the ONE unified blacklist (local + account,
 * account objects resolved by name) as toggle chips.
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
  const [accountTags, setAccountTags] = useState<NhTag[]>([]);
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<NhTag[]>([]);
  const [highlighted, setHighlighted] = useState(0);
  const [ghostDismissed, setGhostDismissed] = useState(false);
  const ghostTextRef = useRef<HTMLDivElement | null>(null);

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

  // Resolve account blacklist objects (cached in main) so account tags
  // show real names/types in the unified list — no `#id` stubs.
  useEffect(() => {
    if (!accountIds.length) return;
    let cancelled = false;
    void window.desktop?.auth
      .syncBlacklist()
      .then((tags) => {
        if (!cancelled) setAccountTags(tags);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [accountIds]);

  // Ghost autocomplete fetch: debounced, min 2 chars, local catalogue.
  useEffect(() => {
    const desktop = window.desktop;
    const text = query.trim();
    if (!desktop || text.length < 2) {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void desktop.api
        .autocompleteTags(text, null, 50)
        .then((result) => {
          if (!cancelled) setSuggestions(result);
        })
        .catch(() => {
          if (!cancelled) setSuggestions([]);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  useEffect(() => {
    // Highlight the first suggestion that actually completes the typed
    // text (server relevance order often leads with a non-prefix
    // match, which would hide the ghost entirely).
    const typed = query.trim().toLowerCase();
    const idx = typed ? suggestions.findIndex((t) => t.name.toLowerCase().startsWith(typed)) : -1;
    setHighlighted(idx >= 0 ? idx : 0);
    // Selection follows new result sets, not every keystroke render.
  }, [suggestions]);

  const applyFilters = (filters: AppSettings['filters']) => {
    void window.desktop?.settings.update({ filters }).then(onSettings);
  };

  const highlightedTag =
    suggestions[Math.min(highlighted, Math.max(0, suggestions.length - 1))];
  const ghostSuffix =
    !ghostDismissed && highlightedTag && query.trim() &&
    highlightedTag.name.toLowerCase().startsWith(query.trim().toLowerCase())
      ? highlightedTag.name.slice(query.trim().length)
      : '';

  const acceptHighlighted = () => {
    // Guard against stale suggestions: only accept when a candidate
    // still matches the CURRENT typed prefix (Enter/Tab must never
    // blacklist a tag from an earlier query). Derive the candidate
    // fresh from the latest suggestions + query so a single Enter
    // right after results land works (no second press needed).
    const typed = query.trim();
    if (!typed) return;
    const candidate =
      suggestions.find((t) => t.name.toLowerCase().startsWith(typed.toLowerCase())) ?? highlightedTag;
    if (!candidate || !candidate.name.toLowerCase().startsWith(typed.toLowerCase())) {
      return;
    }
    // Save the FULL tag object — identical format to TagBrowser/TagChip
    // blacklist saves (not a slim ref).
    applyFilters(toggleBlacklistTag(settings.filters, candidate, accountIds));
    setQuery('');
    setGhostDismissed(true);
    setSuggestions([]);
  };

  // Shared ghost action runner for keyboard + gamepad (pad presses
  // arrive as app:keybind events scoped to this field when focused).
  const blacklistInputRef = useRef<HTMLInputElement | null>(null);
  const runGhostAction = (action: string) => {
    if (action === 'ghost.accept') {
      if (ghostSuffix) acceptHighlighted();
    } else if (action === 'ghost.confirm') {
      acceptHighlighted();
    } else if (action === 'ghost.cycleNext' && suggestions.length > 0) {
      setGhostDismissed(false);
      setHighlighted((i) => (i + 1) % suggestions.length);
    } else if (action === 'ghost.cyclePrev' && suggestions.length > 0) {
      setGhostDismissed(false);
      setHighlighted((i) => (i - 1 + suggestions.length) % suggestions.length);
    } else if (action === 'ghost.dismiss') {
      setGhostDismissed(true);
    }
  };
  const ghostActionRef = useRef(runGhostAction);
  ghostActionRef.current = runGhostAction;
  useEffect(() => {
    const onPad = (e: Event) => {
      if (document.activeElement !== blacklistInputRef.current) return;
      const detail = (e as CustomEvent<{ id: string; scope: string }>).detail;
      if (detail?.scope === 'ghost') ghostActionRef.current(detail.id);
    };
    window.addEventListener('app:keybind', onPad);
    return () => window.removeEventListener('app:keybind', onPad);
  }, []);

  const known = new Map<string, NhTagRef>();
  for (const tag of accountTags) known.set(String(tag.id), tag);
  for (const tag of settings.filters.blacklistTags ?? []) known.set(String(tag.id), tag);
  const effective = new Set(effectiveBlacklistIds(settings.filters, accountIds));
  for (const id of effective) {
    if (!known.has(String(id))) known.set(String(id), { id, type: 'tag', name: `#${id}` });
  }
  const tags = [...known.values()];
  const count = effective.size;

  // Catalogue results while searching: server suggestions when
  // available, otherwise local known-tag matches (account + local
  // blacklist objects). Every row toggles the blacklist in place.
  const queryText = query.trim().toLowerCase();
  const searchResults: NhTagRef[] = queryText
    ? suggestions.length > 0
      ? suggestions
      : tags.filter((tag) => tag.name.toLowerCase().includes(queryText) || (tag.slug ?? '').toLowerCase().includes(queryText))
    : [];

  return (
    <>
      <div className={styles.inlineRow}>
        <span className={styles.hintInline} data-testid="blacklist-count">
          {t('settings.blacklist.count', { count })}
        </span>
      </div>
      <div className={styles.ghostField}>
        <div className={styles.ghostText} ref={ghostTextRef}>
          <span className={styles.ghostTyped} aria-hidden="true">
            {query}
          </span>
          {ghostSuffix ? (
            <button
              type="button"
              className={styles.ghostSuffix}
              data-testid="blacklist-ghost-suffix"
              aria-label={highlightedTag?.name}
              tabIndex={-1}
              onMouseDown={(event) => {
                event.preventDefault();
                acceptHighlighted();
              }}
            >
              {ghostSuffix}
            </button>
          ) : null}
        </div>
        <input
          ref={blacklistInputRef}
          data-keybind-scope="ghost"
          className={styles.blacklistSearchInput}
          type="text"
          data-testid="blacklist-search"
          value={query}
          placeholder={t('settings.blacklist.searchPlaceholder')}
          autoComplete="off"
          onChange={(event) => {
            setQuery(event.target.value);
            setGhostDismissed(false);
          }}
          onFocus={() => setGhostDismissed(false)}
          onBlur={() => setGhostDismissed(true)}
          onScroll={(event) => {
            if (ghostTextRef.current) ghostTextRef.current.scrollLeft = event.currentTarget.scrollLeft;
          }}
          onKeyDown={(event) => {
            // Keybinding engine (ghost scope): Tab is ALWAYS trapped in
            // this field (never focus-cycles) and only accepts when
            // accept is bound to it and a completion is visible.
            const action = matchKeybind(event, 'ghost');
            if (event.key === 'Tab') {
              event.preventDefault();
              if (action === 'ghost.accept') ghostActionRef.current(action);
            } else if (action) {
              event.preventDefault();
              ghostActionRef.current(action);
            }
          }}
        />
      </div>

      {queryText ? (
        searchResults.length ? (
          <div className={styles.chipRow} data-testid="blacklist-results">
            {searchResults.map((tag) => (
              <span key={tag.id} className={styles.tagRow}>
                <TagChip
                  tag={tag}
                  filters={settings.filters}
                  accountBlacklistIds={accountIds}
                  mode="blacklist"
                  onFilters={applyFilters}
                  testId={`blacklist-result-chip-${tag.id}`}
                />
                <TagSignButtons
                  tag={tag}
                  filters={settings.filters}
                  accountBlacklistIds={accountIds}
                  mode="blacklist"
                  onFilters={applyFilters}
                />
              </span>
            ))}
          </div>
        ) : (
          <p className={styles.hint}>{t('settings.blacklist.empty')}</p>
        )
      ) : (
        <TagBrowser
          filters={settings.filters}
          accountBlacklistIds={accountIds}
          mode="blacklist"
          onCycle={applyFilters}
        />
      )}
      <p className={styles.hint}>{t('settings.blacklist.hint')}</p>
    </>
  );
}

// ── Keyboard shortcuts ──────────────────────────────────────────────────

/**
 * Built-in shortcuts display (engine in `app/keybinds.ts`): bindings
 * are fixed presets — keyboard primary slot, controller alt slot —
 * shown here for reference; they are not user-remappable (user
 * direction 2026-12-21).
 */
function KeybindsPanel() {
  const { t } = useI18n();

  const scopeLabelKey: Record<KeybindScope, MessageKey> = {
    ghost: 'keybinds.scopeGhost',
    reader: 'keybinds.scopeReader',
    global: 'keybinds.scopeGlobal',
  };

  return (
    <Panel title={t('keybinds.title')} className={styles.spanFull}>
      <Row label="">
        <span className={styles.hintInline}>{t('keybinds.hint')}</span>
      </Row>
      {(Object.keys(scopeLabelKey) as KeybindScope[]).map((scope) => (
        <div key={scope}>
          <div className={styles.panelDivider} />
          <Row label="">
            <span className={styles.plain}>
              <strong>{t(scopeLabelKey[scope])}</strong>
            </span>
          </Row>
          {KEYBINDS.filter((d) => d.scope === scope).map((def) => (
            <Row key={def.id} label={t(def.labelKey)}>
              <span className={styles.btnGroupEnd}>
                <span className={styles.plain} data-testid={`keybind-${def.id}`}>
                  {resolvedKeyboardChords(def).map(formatChord).join(' / ')}
                </span>
                <span className={styles.hint} data-testid={`keybind-pad-${def.id}`}>
                  {resolvedPadChords(def).map(formatChord).join(' / ') || t('keybinds.none')}
                </span>
              </span>
            </Row>
          ))}
        </div>
      ))}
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
  // Age-gate DOB lives in this card with the API key and is required to
  // log in. Text inputs (MM/DD/YYYY, user direction 2026-12-20 —
  // dropdown under-18 greying was not reliable in practice) with a local
  // string draft: typed text sticks while editing; on blur/Enter a
  // complete, exact-age-18+ date persists to settings, while anything
  // incomplete/invalid/under-18 clears the stored value but keeps the
  // typed text so it can be corrected.
  const dobDraftFrom = (d: NonNullable<AppSettings['ageGateDob']>) => ({
    month: String(d.month).padStart(2, '0'),
    day: String(d.day).padStart(2, '0'),
    year: String(d.year),
  });
  const [dobDraft, setDobDraft] = useState(() =>
    settings.ageGateDob ? dobDraftFrom(settings.ageGateDob) : { month: '', day: '', year: '' }
  );
  // Adopt external stored-DOB changes ONLY when the draft still mirrors
  // the previously stored value. Typed-but-uncommitted text (diverging
  // from stored) must never be clobbered by a settings broadcast —
  // bug found live 2026-12-20 (typed DOB silently reverted).
  const prevStoredDobRef = useRef(settings.ageGateDob ?? null);
  useEffect(() => {
    const stored = settings.ageGateDob ?? null;
    const prev = prevStoredDobRef.current;
    prevStoredDobRef.current = stored;
    const sameDob = (a: typeof stored, b: typeof stored) =>
      a === b || (a !== null && b !== null && a.month === b.month && a.day === b.day && a.year === b.year);
    if (sameDob(prev, stored)) return;
    setDobDraft((cur) => {
      const prevDraft = prev ? dobDraftFrom(prev) : { month: '', day: '', year: '' };
      const mirrorsPrev =
        cur.month === prevDraft.month && cur.day === prevDraft.day && cur.year === prevDraft.year;
      return mirrorsPrev ? (stored ? dobDraftFrom(stored) : { month: '', day: '', year: '' }) : cur;
    });
  }, [settings.ageGateDob]);
  const parseDob = (d: { month: string; day: string; year: string }) => {
    const month = Number.parseInt(d.month, 10);
    const day = Number.parseInt(d.day, 10);
    const year = Number.parseInt(d.year, 10);
    return month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1900 &&
      year <= new Date().getFullYear() && dobIsAdultDob(year, month, day)
      ? { month, day, year }
      : null;
  };
  const dobComplete = parseDob(dobDraft) !== null;
  const commitDob = () => {
    const parsed = parseDob(dobDraft);
    if (parsed) {
      void window.desktop?.settings.update({ ageGateDob: parsed }).then(onSettings);
    } else if (settings.ageGateDob) {
      void window.desktop?.settings.update({ ageGateDob: null }).then(onSettings);
    }
  };
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<MessageKey | null>(null);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);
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
    if (!desktop || !clean || busy || !dobComplete) return;
    setBusy(true);
    setErrorKey(null);
    try {
      // Persist a just-typed (not yet blurred/committed) valid DOB first,
      // so the engine has it for the age gate after sign-in.
      const parsedDob = parseDob(dobDraft);
      if (parsedDob) onSettings(await desktop.settings.update({ ageGateDob: parsedDob }));
      // Renderer-side guard (main verification already caps at 30s):
      // never hang on "Signing in…" — time out into the visible error.
      const loginResult = await Promise.race([
        desktop.auth.loginWithApiKey(clean),
        new Promise<never>((_resolve, reject) =>
          setTimeout(() => reject(new Error('sign-in timed out')), 35_000)
        ),
      ]);
      setState(loginResult);
      setApiKey('');
    } catch {
      setErrorKey('settings.auth.loginFailed');
      await refresh();
    } finally {
      setBusy(false);
    }
  }, [apiKey, busy, refresh, dobComplete, dobDraft, onSettings, parseDob]);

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

  // Signed-in follows the persisted credential; the profile
  // (username) enriches the label once fetched and may lag behind.
  const signedIn = Boolean(state?.isAuthenticated);

  return (
    <Panel title={t('settings.auth.title')} className={styles.spanFull}>
      <Row label={t('settings.auth.title')}>
        <span className={styles.plain}>
          {state?.user
            ? t('settings.auth.signedInAs', { user: state.user.username })
            : signedIn
              ? t('settings.auth.signedIn')
              : t('settings.auth.signedOut')}
        </span>
      </Row>

      {signedIn ? (
        <>
          <Row label="">
            <span className={styles.btnGroupEnd}>
              {syncStatus ? (
                <span data-testid="account-sync-status" className={styles.plain}>
                  {syncStatus}
                </span>
              ) : null}
              <button
                type="button"
                data-testid="account-sync"
                className={styles.secondaryButton}
                title={t('settings.auth.hint')}
                disabled={busy}
                onClick={() => void syncAccountNow()}
              >
                {t('account.syncNow')}
              </button>
              <button
                type="button"
                className={styles.secondaryButton}
                disabled={busy}
                onClick={() => void logout()}
              >
                {t('settings.auth.logout')}
              </button>
            </span>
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
            <span className={styles.hintInline}>{t('settings.auth.hint')}</span>
            <span className={styles.btnGroupEnd}>
              <button
                type="button"
                className={styles.secondaryButton}
                disabled={busy || !apiKey.trim() || !dobComplete}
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
            </span>
          </Row>
        </>
      )}

      <Row label="">
        <label className={styles.checkLabel}>
          <input
            type="checkbox"
            data-testid="remember-login-toggle"
            checked={settings.rememberLogin ?? false}
            onChange={(event) =>
              void window.desktop?.settings
                .update({ rememberLogin: event.target.checked })
                .then(onSettings)
            }
          />
          {t('settings.auth.rememberLogin')}
        </label>
      </Row>

      <Row label={t('settings.privacy.dobMonth')}>
        <input
          className={styles.input}
          type="text"
          inputMode="numeric"
          data-testid="dob-month"
          placeholder="MM"
          maxLength={2}
          value={dobDraft.month}
          onChange={(event) => setDobDraft({ ...dobDraft, month: event.target.value })}
          onBlur={commitDob}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commitDob();
          }}
        />
      </Row>
      <Row label={t('settings.privacy.dobDay')}>
        <input
          className={styles.input}
          type="text"
          inputMode="numeric"
          data-testid="dob-day"
          placeholder="DD"
          maxLength={2}
          value={dobDraft.day}
          onChange={(event) => setDobDraft({ ...dobDraft, day: event.target.value })}
          onBlur={commitDob}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commitDob();
          }}
        />
      </Row>
      <Row label={t('settings.privacy.dobYear')}>
        <input
          className={styles.input}
          type="text"
          inputMode="numeric"
          data-testid="dob-year"
          placeholder="YYYY"
          maxLength={4}
          value={dobDraft.year}
          onChange={(event) => setDobDraft({ ...dobDraft, year: event.target.value })}
          onBlur={commitDob}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commitDob();
          }}
        />
      </Row>
      <Row label="">
        <span className={styles.hintInline}>{t('settings.privacy.dobHint')}</span>
      </Row>

      {errorKey ? <p className={styles.pinBad}>{t(errorKey)}</p> : null}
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
    <Row label={t('settings.privacy.pin')}>
      <div className={styles.pinRow}>
        <input
          className={styles.input}
          type="password"
          value={pin}
          placeholder={t('settings.privacy.pinPlaceholder')}
          onChange={(event) => setPin(event.target.value)}
        />
      <span className={styles.btnGroupEnd}>
        <button type="button" className={styles.secondaryButton} onClick={() => run('set')}>
          {t('settings.privacy.setPin')}
        </button>
        <button type="button" className={styles.secondaryButton} onClick={() => run('verify')}>
          {t('settings.privacy.verifyPin')}
        </button>
        <button type="button" className={styles.secondaryButton} onClick={() => run('clear')}>
          {t('settings.privacy.clearPin')}
        </button>
      </span>
        {message ? (
          <span className={message.ok ? styles.pinOk : styles.pinBad}>{t(message.key)}</span>
        ) : null}
      </div>
    </Row>
  );
}


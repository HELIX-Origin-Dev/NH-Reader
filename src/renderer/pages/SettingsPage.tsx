import { useCallback, useState, type ReactNode } from 'react';
import { SUPPORTED_LOCALES } from '@shared/types';
import type {
  AppInfo,
  AppSettings,
  FilterSettings,
  LanguageFilter,
  ReaderMode,
  ReaderFit,
  ReadingDirection,
} from '@shared/types';
import { cycleTagChip, tagChipState } from '@shared/filterEngine';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n';
import styles from './settings.module.scss';

/**
 * Settings — filters (with the tri-state tag chips and profiles), reader,
 * downloads and privacy/PIN.
 *
 * Every control writes through the settings bridge and reports the full new
 * state upward; there is no local mirror of persisted values. Tag rules use
 * the org-standard chip cycle (filter → block → off) — the chip list shows
 * the *active rules*; tags themselves are cycled where they are encountered
 * (gallery detail, browse pages).
 */
interface SettingsPageProps {
  info: AppInfo | null;
  settings: AppSettings | null;
  onSettings: (next: AppSettings) => void;
  onQuit: () => void;
}

const LANG_KEYS: Record<LanguageFilter, MessageKey> = {
  all: 'settings.filters.langAll',
  english: 'settings.filters.langEnglish',
  japanese: 'settings.filters.langJapanese',
  chinese: 'settings.filters.langChinese',
};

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

export function SettingsPage({ info, settings, onSettings, onQuit }: SettingsPageProps) {
  const { t } = useI18n();

  const patch = useCallback(
    (partial: Partial<AppSettings>) => {
      if (!settings) return;
      void window.desktop?.settings.update(partial).then(onSettings);
    },
    [settings, onSettings]
  );

  if (!settings) {
    return (
      <section className={styles.page}>
        <h1 className={styles.pageTitle}>{t('settings.title')}</h1>
      </section>
    );
  }

  const { filters, reader } = settings;

  return (
    <section className={styles.page}>
      <h1 className={styles.pageTitle}>{t('settings.title')}</h1>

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
                {locale}
              </option>
            ))}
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

      {/* ── Filters ─────────────────────────────────────────────────── */}
      <Panel title={t('settings.filters.title')}>
        <Row label={t('settings.filters.active')}>
          <div>
            <TagRuleChips
              filters={filters}
              onCycle={(next) => patch({ filters: next })}
            />
            <p className={styles.hint}>{t('settings.filters.hint')}</p>
          </div>
        </Row>

        <Row label="">
          <label className={styles.checkLabel}>
            <input
              type="checkbox"
              checked={filters.hardHideBlacklisted}
              onChange={(event) =>
                patch({ filters: { ...filters, hardHideBlacklisted: event.target.checked } })
              }
            />
            {t('settings.filters.hardHide')}
          </label>
          <label className={styles.checkLabel}>
            <input
              type="checkbox"
              checked={filters.syncWithAccountBlacklist}
              onChange={(event) =>
                patch({
                  filters: { ...filters, syncWithAccountBlacklist: event.target.checked },
                })
              }
            />
            {t('settings.filters.syncBlacklist')}
          </label>
        </Row>

        <Row label={t('settings.filters.requiredLanguage')}>
          <select
            className={styles.select}
            value={filters.requiredLanguage}
            onChange={(event) =>
              patch({
                filters: { ...filters, requiredLanguage: event.target.value as LanguageFilter },
              })
            }
          >
            {(Object.keys(LANG_KEYS) as LanguageFilter[]).map((value) => (
              <option key={value} value={value}>
                {t(LANG_KEYS[value])}
              </option>
            ))}
          </select>
        </Row>

        <Row label={t('settings.filters.excludedLanguages')}>
          <div className={styles.checkGroup}>
            {(['english', 'japanese', 'chinese'] as const).map((language) => (
              <label key={language} className={styles.checkLabel}>
                <input
                  type="checkbox"
                  checked={filters.excludedLanguages.includes(language)}
                  onChange={(event) => {
                    const excludedLanguages = event.target.checked
                      ? [...filters.excludedLanguages, language]
                      : filters.excludedLanguages.filter((l) => l !== language);
                    patch({ filters: { ...filters, excludedLanguages } });
                  }}
                />
                {t(LANG_KEYS[language])}
              </label>
            ))}
          </div>
        </Row>

        <Row label={t('settings.filters.minPages')}>
          <NumberField
            value={filters.minPages}
            min={0}
            onCommit={(minPages) => patch({ filters: { ...filters, minPages } })}
          />
        </Row>
        <Row label={t('settings.filters.maxPages')}>
          <NumberField
            value={filters.maxPages}
            min={0}
            onCommit={(maxPages) => patch({ filters: { ...filters, maxPages } })}
          />
        </Row>
        <Row label={t('settings.filters.keywords')}>
          <CommaListField
            values={filters.mutedKeywords}
            onCommit={(mutedKeywords) => patch({ filters: { ...filters, mutedKeywords } })}
          />
        </Row>

        <FilterProfiles settings={settings} onSettings={onSettings} />
      </Panel>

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
      </Panel>

      {/* ── Privacy ─────────────────────────────────────────────────── */}
      <Panel title={t('settings.privacy.title')}>
        <Row label="">
          <label className={styles.checkLabel}>
            <input
              type="checkbox"
              checked={settings.sfwBlur}
              onChange={(event) => patch({ sfwBlur: event.target.checked })}
            />
            {t('settings.privacy.sfwBlur')}
          </label>
        </Row>
        <Row label={t('settings.privacy.bossKey')}>
          <CommaListField
            values={settings.bossKey ? [settings.bossKey] : []}
            onCommit={(values) => patch({ bossKey: values[0] ?? '' })}
          />
        </Row>
        <PinPanel />
      </Panel>
    </section>
  );
}

// ── Tag rule chips (org-standard cycle) ───────────────────────────────────

function TagRuleChips({
  filters,
  onCycle,
}: {
  filters: FilterSettings;
  onCycle: (next: FilterSettings) => void;
}) {
  const { t } = useI18n();
  const rules = [...filters.requiredTags, ...filters.excludedTags];

  if (rules.length === 0) {
    return <p className={styles.hint}>{t('settings.filters.empty')}</p>;
  }

  return (
    <div className={styles.chipRow}>
      {rules.map((tag) => {
        const state = tagChipState(filters, tag.id);
        return (
          <button
            key={`${tag.id}`}
            type="button"
            className={`${styles.chip} ${state === 'filter' ? styles.chipFilter : styles.chipBlock}`}
            title={t('settings.filters.hint')}
            onClick={() => onCycle(cycleTagChip(filters, tag))}
          >
            {tag.name}
            <small>{state === 'filter' ? t('settings.filters.stateFilter') : t('settings.filters.stateBlock')}</small>
          </button>
        );
      })}
    </div>
  );
}

// ── Filter profiles ───────────────────────────────────────────────────────

function FilterProfiles({
  settings,
  onSettings,
}: {
  settings: AppSettings;
  onSettings: (next: AppSettings) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const save = () => {
    const clean = name.trim();
    if (!clean) return;
    setName('');
    void window.desktop?.settings.saveFilterProfile(clean).then(onSettings);
  };

  const commitRename = (profileId: string) => {
    const clean = renameDraft.trim();
    setRenamingId(null);
    if (clean) {
      void window.desktop?.settings.renameFilterProfile(profileId, clean).then(onSettings);
    }
  };

  return (
    <div className={styles.profiles}>
      <h3 className={styles.subheading}>{t('settings.filters.profiles')}</h3>
      <div className={styles.profileCreate}>
        <input
          className={styles.input}
          value={name}
          placeholder={t('settings.filters.namePlaceholder')}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') save();
          }}
        />
        <button
          type="button"
          className={styles.secondaryButton}
          disabled={!name.trim()}
          onClick={save}
        >
          {t('settings.filters.save')}
        </button>
      </div>

      {settings.filterProfiles.length > 0 ? (
        <ul className={styles.profileList}>
          {settings.filterProfiles.map((profile) => (
            <li key={profile.id} className={styles.profileRow}>
              {renamingId === profile.id ? (
                <input
                  className={styles.input}
                  value={renameDraft}
                  autoFocus
                  onChange={(event) => setRenameDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') commitRename(profile.id);
                    if (event.key === 'Escape') setRenamingId(null);
                  }}
                  onBlur={() => commitRename(profile.id)}
                />
              ) : (
                <span className={styles.profileName}>{profile.name}</span>
              )}
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() =>
                  void window.desktop?.settings.applyFilterProfile(profile.id).then(onSettings)
                }
              >
                {t('settings.filters.apply')}
              </button>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => {
                  // Electron has no window.prompt — rename is inline.
                  setRenamingId(profile.id);
                  setRenameDraft(profile.name);
                }}
              >
                {t('settings.filters.rename')}
              </button>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() =>
                  void window.desktop?.settings.deleteFilterProfile(profile.id).then(onSettings)
                }
              >
                {t('settings.filters.delete')}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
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

// ── Layout atoms ──────────────────────────────────────────────────────────

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.panel}>
      <h2 className={styles.panelHeading}>{title}</h2>
      <div className={styles.panelBody}>{children}</div>
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.row}>
      <span className={styles.rowLabel}>{label}</span>
      <div className={styles.rowControl}>{children}</div>
    </div>
  );
}

/** Numeric field that commits on blur/Enter — no update-per-keystroke churn. */
function NumberField({
  value,
  min,
  onCommit,
}: {
  value: number;
  min: number;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));

  const commit = () => {
    const parsed = Number.parseInt(draft, 10);
    const next = Number.isFinite(parsed) ? Math.max(min, parsed) : value;
    setDraft(String(next));
    if (next !== value) onCommit(next);
  };

  return (
    <input
      className={styles.input}
      type="number"
      min={min}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit();
      }}
    />
  );
}

/** Comma-separated string list, committed on blur/Enter. */
function CommaListField({
  values,
  onCommit,
}: {
  values: string[];
  onCommit: (values: string[]) => void;
}) {
  const [draft, setDraft] = useState(values.join(', '));

  const commit = () => {
    const next = draft
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    if (next.join('\u0000') !== values.join('\u0000')) onCommit(next);
  };

  return (
    <input
      className={styles.input}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit();
      }}
    />
  );
}


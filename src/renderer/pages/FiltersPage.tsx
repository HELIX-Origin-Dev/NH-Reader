import { useCallback, useEffect, useState } from 'react';
import type {
  AppSettings,
  FilterSettings,
  LanguageFilter,
} from '@shared/types';
import { useI18n } from '../i18n/I18nProvider';
import type { MessageKey } from '../i18n';
import { syncAccount } from '../app/accountSync';
import { TagBrowser } from './TagBrowser';
import { TagChip, TagSignButtons } from './TagChip';
import { CommaListField, NumberField, Panel, Row } from './formAtoms';
import styles from './settings.module.scss';

/**
 * Filters — the hard-filter rules, their tag chips (org click-to-cycle
 * plus explicit +/− selector buttons) and named profiles. Hosted as a
 * Settings sub-page (in-window page swap with Back — no child windows,
 * user direction 2026-12-21). Blacklist has its own Settings sub-page.
 */
const LANG_KEYS: Record<LanguageFilter, MessageKey> = {
  all: 'settings.filters.langAll',
  english: 'settings.filters.langEnglish',
  japanese: 'settings.filters.langJapanese',
  chinese: 'settings.filters.langChinese',
};

interface FiltersPageProps {
  settings: AppSettings | null;
  onSettings: (next: AppSettings) => void;
  /** Hosted in the Settings filters sub-page: drop the page heading, tighten spacing. */
  embedded?: boolean;
}

export function FiltersPage({ settings, onSettings, embedded = false }: FiltersPageProps) {
  const { t } = useI18n();
  const [accountIds, setAccountIds] = useState<number[]>([]);
  const [authenticated, setAuthenticated] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);
  const [sectionTab, setSectionTab] = useState<'rules' | 'tags'>('rules');

  // Account blacklist state: chip display precedence + sync diffs.
  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    let cancelled = false;
    void desktop.auth.getState().then((state) => {
      if (!cancelled) {
        setAccountIds(state.accountBlacklistIds);
        setAuthenticated(state.isAuthenticated);
      }
    });
    const off = desktop.on.authChanged((state) => {
      setAccountIds(state.accountBlacklistIds);
      setAuthenticated(state.isAuthenticated);
    });
    return () => {
      cancelled = true;
      off();
    };
  }, []);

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
        <h1 className={styles.pageTitle}>{t('settings.filters.title')}</h1>
      </section>
    );
  }

  const { filters } = settings;

  // Global two-way sync (filters + favourites). Local toggles stay local
  // until this runs. See app/accountSync.ts.
  const runGlobalSync = async () => {
    const desktop = window.desktop;
    if (!desktop || syncBusy) return;
    if (!authenticated) {
      setSyncStatus(t('account.signInFirst'));
      return;
    }
    setSyncBusy(true);
    setSyncStatus(null);
    try {
      const result = await syncAccount(desktop, filters);
      patch({ filters: result.filters });
      setSyncStatus(t('account.syncDone', { count: result.accountTagCount }));
    } catch {
      setSyncStatus(t('account.syncFailed'));
    } finally {
      setSyncBusy(false);
    }
  };

  return (
    <section
      className={`${styles.page} ${embedded ? styles.pageEmbedded : ''}`}
      data-testid="filters-page"
    >
      {embedded ? null : <h1 className={styles.pageTitle}>{t('settings.filters.title')}</h1>}

      {/* Section tabs (Discover subnav standard): each section is its
          own sub-page — Rules, then the per-type tag browser. */}
      <div className={styles.pageTabs} role="tablist" aria-label={t('settings.filters.title')}>
        <button
          type="button"
          role="tab"
          aria-selected={sectionTab === 'rules'}
          data-testid="filters-tab-rules"
          className={`${styles.topTabBtn} ${sectionTab === 'rules' ? styles.topTabBtnActive : ''}`}
          onClick={() => setSectionTab('rules')}
        >
          {t('settings.filters.title')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={sectionTab === 'tags'}
          data-testid="filters-tab-tags"
          className={`${styles.topTabBtn} ${sectionTab === 'tags' ? styles.topTabBtnActive : ''}`}
          onClick={() => setSectionTab('tags')}
        >
          {t('filters.browseTags')}
        </button>
      </div>

      {sectionTab === 'rules' ? (
      <div className={styles.cardGrid}>
      <Panel title={t('settings.filters.title')}>
        <Row label={t('settings.filters.active')}>
          <div>
            <TagRuleChips
              filters={filters}
              accountBlacklistIds={accountIds}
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

        <Row label="">
          <button
            type="button"
            data-testid="filters-sync"
            className={styles.secondaryButton}
            disabled={syncBusy}
            onClick={() => void runGlobalSync()}
          >
            {t('account.syncNow')}
          </button>
          {syncStatus ? (
            <span data-testid="filters-sync-status" className={styles.plain}>
              {syncStatus}
            </span>
          ) : null}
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
      </div>
      ) : null}

      {sectionTab === 'tags' ? (
      <TagBrowser
        filters={filters}
        accountBlacklistIds={accountIds}
        mode="filter"
        className={styles.spanAll}
        onCycle={(next) => patch({ filters: next })}
      />
      ) : null}
    </section>
  );
}

// ── Tag rule chips (org-standard cycle) ───────────────────────────────────

function TagRuleChips({
  filters,
  onCycle,
  accountBlacklistIds,
}: {
  filters: FilterSettings;
  onCycle: (next: FilterSettings) => void;
  accountBlacklistIds: number[];
}) {
  const { t } = useI18n();
  const rules = [...filters.requiredTags, ...filters.excludedTags];

  if (rules.length === 0) {
    return <p className={styles.hint}>{t('settings.filters.empty')}</p>;
  }

  return (
    <div className={styles.chipRow}>
      {rules.map((tag) => (
        <span key={tag.id} className={styles.tagRow}>
          <TagChip
            tag={tag}
            filters={filters}
            accountBlacklistIds={accountBlacklistIds}
            onFilters={onCycle}
          />
          <TagSignButtons
            tag={tag}
            filters={filters}
            accountBlacklistIds={accountBlacklistIds}
            onFilters={onCycle}
          />
        </span>
      ))}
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
            <li
              key={profile.id}
              className={`${styles.profileRow} ${profile.id === settings.activeFilterProfileId ? styles.profileActive : ''}`}
              aria-current={profile.id === settings.activeFilterProfileId ? 'true' : undefined}
            >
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
                <span className={styles.profileName}>
                  {profile.name}
                  {profile.id === settings.activeFilterProfileId ? (
                    <span className={styles.profileActiveBadge}>
                      {t('settings.filters.activeProfile')}
                    </span>
                  ) : null}
                </span>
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
                data-testid={`filter-profile-update-${profile.id}`}
                title={t('settings.filters.updateProfileHint')}
                onClick={() =>
                  void window.desktop?.settings
                    .saveFilterProfile(profile.name, profile.id)
                    .then(onSettings)
                }
              >
                {t('settings.filters.updateProfile')}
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


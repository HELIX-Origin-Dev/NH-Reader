import { useEffect } from 'react';
import type { FilterSettings, NhTagRef } from '@shared/types';
import { effectiveBlacklistIds } from '@shared/filterEngine';
import { useI18n } from '../i18n/I18nProvider';
import { TagBrowser } from './TagBrowser';
import { TagChip } from './TagChip';
import styles from './settings.module.scss';

/**
 * Blacklist child window — the blacklist's own tag section, kept out of
 * the settings page proper so the page stays uncluttered. Modal overlay
 * (backdrop / Esc / Close dismisses): the current blacklist as binary
 * toggle chips (1 click blacklists, 2nd click removes = null; local-only
 * until the global two-way sync), plus a blacklist-mode tag browser for
 * adding/removing tags by type. Account-only ids not yet merged with
 * objects by a sync show as `#id` stubs.
 */
export function BlacklistWindow({
  filters,
  accountBlacklistIds,
  onToggle,
  onClose,
}: {
  filters: FilterSettings;
  accountBlacklistIds: number[];
  onToggle: (next: FilterSettings) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const known = new Map<string, NhTagRef>();
  for (const tag of filters.blacklistTags ?? []) known.set(String(tag.id), tag);
  const effective = new Set(effectiveBlacklistIds(filters, accountBlacklistIds));
  for (const id of effective) {
    if (!known.has(String(id))) known.set(String(id), { id, type: 'tag', name: `#${id}` });
  }
  const tags = [...known.values()];

  return (
    <div
      className={styles.windowOverlay}
      data-testid="blacklist-window-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className={styles.windowPanel}
        role="dialog"
        aria-modal="true"
        aria-label={t('settings.blacklist.title')}
        data-testid="blacklist-window"
      >
        <div className={styles.windowHeader}>
          <h2 className={styles.windowTitle}>{t('settings.blacklist.title')}</h2>
          <button
            type="button"
            className={styles.secondaryButton}
            data-testid="blacklist-close"
            autoFocus
            onClick={onClose}
          >
            {t('settings.blacklist.close')}
          </button>
        </div>

        <div className={styles.windowBody}>
          {tags.length === 0 ? (
            <p className={styles.hint}>{t('settings.blacklist.empty')}</p>
          ) : (
            <div className={styles.chipRow} data-testid="blacklist-list">
              {tags.map((tag) => (
                <TagChip
                  key={tag.id}
                  tag={tag}
                  filters={filters}
                  accountBlacklistIds={accountBlacklistIds}
                  mode="blacklist"
                  onFilters={onToggle}
                  testId={`blacklist-chip-${tag.id}`}
                />
              ))}
            </div>
          )}
          <p className={styles.hint}>{t('settings.blacklist.hint')}</p>

          <TagBrowser
            filters={filters}
            accountBlacklistIds={accountBlacklistIds}
            mode="blacklist"
            onCycle={onToggle}
          />
        </div>
      </div>
    </div>
  );
}

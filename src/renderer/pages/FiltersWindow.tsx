import { useEffect } from 'react';
import type { AppSettings } from '@shared/types';
import { useI18n } from '../i18n/I18nProvider';
import { FiltersPage } from './FiltersPage';
import styles from './settings.module.scss';

/**
 * Filters child window — the tag/filter rules UI (formerly the
 * `#/filters` routed page) hosted as a modal window managed from
 * Settings, same pattern as the blacklist/queue windows. Filters
 * don't need a bottom-bar destination of their own; the tag browser
 * and profile machinery belong behind the Settings entry point.
 * Deep link: `#/settings?filters=1` opens this window on arrival.
 */
export function FiltersWindow({
  settings,
  onSettings,
  onClose,
}: {
  settings: AppSettings | null;
  onSettings: (next: AppSettings) => void;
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

  return (
    <div
      className={styles.windowOverlay}
      data-testid="filters-window-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className={`${styles.windowPanel} ${styles.windowPanelWide}`}
        role="dialog"
        aria-modal="true"
        aria-label={t('settings.filters.title')}
        data-testid="filters-window"
      >
        <div className={styles.windowHeader}>
          <h2 className={styles.windowTitle}>{t('settings.filters.title')}</h2>
          <button
            type="button"
            className={styles.secondaryButton}
            data-testid="filters-close"
            autoFocus
            onClick={onClose}
          >
            {t('settings.blacklist.close')}
          </button>
        </div>
        <div className={styles.windowBody}>
          <FiltersPage settings={settings} onSettings={onSettings} embedded />
        </div>
      </div>
    </div>
  );
}

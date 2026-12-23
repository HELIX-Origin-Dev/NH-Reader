import { ArrowLeft } from 'lucide-react';
import { goBack, useCanGoBack } from '../app/useRoute';
import { useI18n } from '../i18n/I18nProvider';
import styles from './backbutton.module.scss';

/**
 * Per-page back button (user direction 2026-12-23): each page renders
 * its own back control in its own header layout, shown only when back
 * navigation exists. Desktop only — mobile pages keep the app-bar back
 * button in the shell header. (Reader and Download Queue already have
 * their own purpose-built back controls and don't use this.)
 */
export function BackButton() {
  const { t } = useI18n();
  const canGoBack = useCanGoBack();
  const platform =
    typeof document !== 'undefined' ? document.documentElement.dataset.platform : undefined;
  if (!canGoBack || platform === 'android' || platform === 'ios') return null;
  return (
    <button
      type="button"
      className={styles.backButton}
      data-testid="page-back"
      aria-label={t('topbar.back')}
      title={t('topbar.back')}
      onClick={goBack}
    >
      <ArrowLeft size={16} aria-hidden="true" />
    </button>
  );
}

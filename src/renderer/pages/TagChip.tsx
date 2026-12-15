import type { FilterSettings, NhTagRef } from '@shared/types';
import { cycleTagChip, tagChipState } from '@shared/filterEngine';
import { useI18n } from '../i18n/I18nProvider';
import styles from './chip.module.scss';

/**
 * The org-standard tag chip — **click cycles filter → block → off** — as one
 * shared component, used by Settings (rule list), Browse (tag header) and
 * Gallery (tag groups). State colour is the information; the label repeats it
 * for screen readers and for users who don't read the colour.
 */
export function TagChip({
  tag,
  filters,
  onFilters,
}: {
  tag: NhTagRef;
  filters: FilterSettings;
  onFilters: (next: FilterSettings) => void;
}) {
  const { t } = useI18n();
  const state = tagChipState(filters, tag.id);

  return (
    <button
      type="button"
      className={`${styles.chip} ${state === 'filter' ? styles.chipFilter : ''} ${
        state === 'block' ? styles.chipBlock : ''
      } ${state === 'off' ? styles.chipOff : ''}`}
      title={t('settings.filters.hint')}
      onClick={() => onFilters(cycleTagChip(filters, tag))}
    >
      {tag.name}
      <small>
        {state === 'filter'
          ? t('settings.filters.stateFilter')
          : state === 'block'
            ? t('settings.filters.stateBlock')
            : ''}
      </small>
    </button>
  );
}

import type { FilterSettings, NhTagRef } from '@shared/types';
import { isBlacklisted, tagChipState, toggleBlacklistTag, cycleTagChip } from '@shared/filterEngine';
import { formatCompactCount } from '../app/galleryMeta';
import { useI18n } from '../i18n/I18nProvider';
import styles from './chip.module.scss';

/**
 * The org-standard tag chip. Two modes:
 *
 *  - `filter` (default, everywhere): click cycles filter → block → off
 *    over the local filter rules. A blacklisted tag is greyed out and
 *    disabled — it is not selectable as a filter until removed from
 *    the blacklist (its own Settings section).
 *  - `blacklist`: binary toggle over the blacklist proper —
 *    1 click blacklists, 2nd click removes (null). Used by the
 *    blacklist's own tag section and list.
 *
 * State colour is the information; the label repeats it for screen
 * readers and for users who don't read the colour.
 */
export function TagChip({
  tag,
  filters,
  onFilters,
  count,
  testId,
  accountBlacklistIds = [],
  mode = 'filter',
}: {
  tag: NhTagRef;
  filters: FilterSettings;
  onFilters: (next: FilterSettings) => void;
  /** Optional gallery count, shown compact (`10.8k`) in tag listings. */
  count?: number;
  testId?: string;
  /** Account blacklist ids — effective blacklist greys filter chips out. */
  accountBlacklistIds?: number[];
  mode?: 'filter' | 'blacklist';
}) {
  const { t } = useI18n();
  const blacklisted = isBlacklisted(filters, tag.id, accountBlacklistIds);
  const state = tagChipState(filters, tag.id);
  const greyedOut = mode === 'filter' && blacklisted;

  const label = blacklisted
    ? t('settings.filters.stateBlacklisted')
    : state === 'filter'
      ? t('settings.filters.stateFilter')
      : state === 'block'
        ? t('settings.filters.stateBlock')
        : '';

  const className = [
    styles.chip,
    greyedOut
      ? styles.chipBlacklisted
      : blacklisted || state === 'block'
        ? styles.chipBlock
        : state === 'filter'
          ? styles.chipFilter
          : styles.chipOff,
  ].join(' ');

  return (
    <button
      type="button"
      data-testid={testId}
      data-tag-id={tag.id}
      data-blacklisted={blacklisted || undefined}
      className={className}
      title={greyedOut ? t('settings.filters.blacklistedHint') : t('settings.filters.hint')}
      disabled={greyedOut}
      aria-disabled={greyedOut || undefined}
      onClick={() =>
        onFilters(
          mode === 'blacklist'
            ? toggleBlacklistTag(filters, tag, accountBlacklistIds)
            : cycleTagChip(filters, tag, accountBlacklistIds)
        )
      }
    >
      {tag.name}
      {count !== undefined ? <span className={styles.count}>{formatCompactCount(count)}</span> : null}
      <small>{label}</small>
    </button>
  );
}

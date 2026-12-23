import type { FilterSettings, NhTagRef } from '@shared/types';
import {
  isBlacklisted,
  tagChipState,
  toggleBlacklistTag,
  cycleTagChip,
  setTagFilterState,
} from '@shared/filterEngine';
import { formatCompactCount } from '../app/galleryMeta';
import { useI18n } from '../i18n/I18nProvider';
import styles from './chip.module.scss';

/**
 * The org-standard tag chip. Two modes:
 *
 *  - `filter` (default, everywhere): click cycles filter → block → off
 *    over the local filter rules. +/- semantics (org standard, from
 *    R34V): off/neutral shows a muted "+" (tag allowed — same as not
 *    including it), filter shows a strong "+" (tag required), block
 *    shows "−" (tag excluded). A blacklisted tag is greyed out and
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

  const glyph = blacklisted || state === 'block' ? '−' : '+';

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
      <span className={styles.stateGlyph} aria-hidden="true">
        {glyph}
      </span>
      {tag.name}
      {count !== undefined ? <span className={styles.count}>{formatCompactCount(count)}</span> : null}
      <small>{label}</small>
    </button>
  );
}

/**
 * Explicit +/− selector buttons for a tag (Filters/Blacklist pages):
 * direct-set instead of click-to-cycle. Filter mode: + = required,
 * − = excluded (pressing the active one again clears to neutral).
 * Blacklist mode: + = blacklist it, − = remove from blacklist.
 */
export function TagSignButtons({
  tag,
  filters,
  onFilters,
  accountBlacklistIds = [],
  mode = 'filter',
}: {
  tag: NhTagRef;
  filters: FilterSettings;
  onFilters: (next: FilterSettings) => void;
  accountBlacklistIds?: number[];
  mode?: 'filter' | 'blacklist';
}) {
  const { t } = useI18n();
  const blacklisted = isBlacklisted(filters, tag.id, accountBlacklistIds);
  const state = tagChipState(filters, tag.id);
  const greyed = mode === 'filter' && blacklisted;
  const plusPressed = mode === 'blacklist' ? blacklisted : state === 'filter';
  const minusPressed = mode === 'filter' && state === 'block';

  const onPlus = () => {
    if (mode === 'blacklist') {
      if (!blacklisted) onFilters(toggleBlacklistTag(filters, tag, accountBlacklistIds));
    } else {
      onFilters(setTagFilterState(filters, tag, accountBlacklistIds, state === 'filter' ? 'off' : 'filter'));
    }
  };
  const onMinus = () => {
    if (mode === 'blacklist') {
      if (blacklisted) onFilters(toggleBlacklistTag(filters, tag, accountBlacklistIds));
    } else {
      onFilters(setTagFilterState(filters, tag, accountBlacklistIds, state === 'block' ? 'off' : 'block'));
    }
  };

  return (
    <span className={styles.signBtns}>
      <button
        type="button"
        className={styles.signBtn}
        data-testid={`tag-sign-plus-${tag.id}`}
        aria-label={t('browse.includeTerm')}
        aria-pressed={plusPressed}
        disabled={greyed || (mode === 'blacklist' && blacklisted)}
        onClick={onPlus}
      >
        +
      </button>
      <button
        type="button"
        className={styles.signBtn}
        data-testid={`tag-sign-minus-${tag.id}`}
        aria-label={t('browse.excludeTerm')}
        aria-pressed={minusPressed}
        disabled={greyed || (mode === 'blacklist' && !blacklisted)}
        onClick={onMinus}
      >
        −
      </button>
    </span>
  );
}

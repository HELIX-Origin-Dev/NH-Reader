import { useState, type ReactNode } from 'react';
import styles from './settings.module.scss';

/**
 * Shared form atoms for Settings and Filters pages — panel/row layout
 * plus blur-committed numeric and comma-list fields (no
 * update-per-keystroke churn against the settings bridge).
 */

export function Panel({
  title,
  children,
  className,
}: {
  title: string;
  children: ReactNode;
  /** Extra layout class (e.g. span-all in the settings card grid). */
  className?: string;
}) {
  return (
    <section className={`${styles.panel} ${className ?? ''}`}>
      <h2 className={styles.panelHeading}>{title}</h2>
      <div className={styles.panelBody}>{children}</div>
    </section>
  );
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={label ? styles.row : `${styles.row} ${styles.rowFull}`}>
      <span className={styles.rowLabel}>{label}</span>
      <div className={styles.rowControl}>{children}</div>
    </div>
  );
}

/** Numeric field that commits on blur/Enter — no update-per-keystroke churn. */
export function NumberField({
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
export function CommaListField({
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

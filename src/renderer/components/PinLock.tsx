import { useState } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import styles from './pinlock.module.scss';

/**
 * Launch PIN lock — replaces the whole shell at startup when a PIN is set.
 * The PIN is verified by the main process (`privacy:verifyPin`); nothing
 * about it is decided in the renderer beyond showing/hiding this card.
 */
export function PinLock({ onUnlocked }: { onUnlocked: () => void }) {
  const { t } = useI18n();
  const [pin, setPin] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const desktop = window.desktop;
    if (!desktop || busy || !pin) return;
    setBusy(true);
    void desktop.settings
      .verifyPin(pin)
      .then((ok) => {
        if (ok) {
          setPin('');
          onUnlocked();
        } else {
          setInvalid(true);
        }
      })
      .catch(() => setInvalid(true))
      .finally(() => setBusy(false));
  };

  return (
    <div className={styles.overlay} data-testid="pin-lock">
      <form className={styles.card} onSubmit={submit}>
        <span className={styles.badge} aria-hidden="true">
          🔒
        </span>
        <h2 className={styles.title}>{t('pin.title')}</h2>
        <p className={styles.subtitle}>{t('pin.subtitle')}</p>
        <input
          data-testid="pin-input"
          className={styles.input}
          type="password"
          inputMode="numeric"
          value={pin}
          autoFocus
          autoComplete="off"
          onChange={(event) => {
            setPin(event.target.value);
            setInvalid(false);
          }}
        />
        {invalid ? (
          <p className={styles.error} data-testid="pin-error">
            {t('pin.invalid')}
          </p>
        ) : null}
        <button type="submit" data-testid="pin-unlock" className={styles.button} disabled={busy || !pin}>
          {t('pin.unlock')}
        </button>
      </form>
    </div>
  );
}

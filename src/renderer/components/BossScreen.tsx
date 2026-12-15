import { useEffect, useState } from 'react';
import styles from './boss.module.scss';

/**
 * Boss screen — the neutral surface the boss key hides the app behind.
 *
 * Subscribes to the contract's `bossKey` event on its own, so the app shell
 * only mounts it. Pressing the hotkey again toggles back: the main-process
 * registration keeps firing regardless of what the screen shows.
 *
 * Deliberately shows *nothing* — no title, no hint, no window into the app.
 * A silent wall clock is the only content, formatted for the viewer's
 * locale, so the screen reads as an idle desktop rather than a hidden app.
 */
export function BossScreen() {
  const [hidden, setHidden] = useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    return desktop.on.bossKey(() => setHidden((value) => !value));
  }, []);

  useEffect(() => {
    if (!hidden) return;
    const handle = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(handle);
  }, [hidden]);

  if (!hidden) return null;

  return (
    <div
      className={styles.screen}
      role="button"
      tabIndex={-1}
      aria-hidden="true"
      onClick={() => setHidden(false)}
    >
      <time className={styles.clock} dateTime={now.toISOString()}>
        {now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
      </time>
    </div>
  );
}

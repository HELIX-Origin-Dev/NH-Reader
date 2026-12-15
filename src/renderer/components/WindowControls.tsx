import { Minus, Square, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider';
import { windowControlLayout, type WindowControlAction } from '../app/windowControls';
import styles from './windowcontrols.module.scss';

/**
 * Custom title-bar window controls for Windows/Linux (compact inset-bevel
 * keys, flush right). On macOS this renders nothing: the OS provides the
 * traffic-light buttons via `titleBarStyle: 'hiddenInset'` in main —
 * recreating them here would override the platform convention.
 */
const ICONS: Record<WindowControlAction, typeof Minus> = {
  minimize: Minus,
  maximize: Square,
  close: X,
};

export function WindowControls({
  platform,
  controls,
}: {
  platform: string | undefined;
  controls?: 'native' | 'custom';
}) {
  const { t } = useI18n();
  const layout = windowControlLayout(platform, controls);

  if (layout.kind === 'native') return null;

  const run = (action: WindowControlAction) => {
    const bridge = window.desktop;
    if (!bridge) return;
    if (action === 'minimize') void bridge.window.minimize();
    else if (action === 'maximize') void bridge.window.maximize();
    else void bridge.window.close();
  };

  return (
    <div className={styles.group} data-testid="window-controls" data-placement={layout.side}>
      {layout.order.map((action) => (
        <button
          key={action}
          type="button"
          data-testid={`window-${action}`}
          data-action={action}
          className={`${styles.button} ${action === 'close' ? styles.close : ''}`}
          aria-label={t(
            action === 'minimize' ? 'window.minimize' : action === 'maximize' ? 'window.maximize' : 'window.close'
          )}
          onClick={() => run(action)}
        >
          {(() => {
            const Icon = ICONS[action];
            return <Icon size={16} aria-hidden="true" />;
          })()}
        </button>
      ))}
    </div>
  );
}

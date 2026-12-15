import { useCallback, useEffect, useState } from 'react';
import styles from './App.module.scss';
import type { AppInfo, AppSettings } from '@shared/types';
import { isSupportedLocale } from '@shared/types';
import { navSectionFor } from './app/route';
import { navigate, useRoute } from './app/useRoute';
import { I18nProvider, useI18n } from './i18n/I18nProvider';
import { BossScreen } from './components/BossScreen';
import { BrowsePage } from './pages/BrowsePage';
import { GalleryPage } from './pages/GalleryPage';
import { LibraryPage } from './pages/LibraryPage';
import { ReaderPage } from './pages/ReaderPage';
import { SettingsPage } from './pages/SettingsPage';

/**
 * Application shell.
 *
 * Owns the persistent frame — title bar, navigation and content region — and
 * routes between pages. Feature surfaces live in `pages/`; this file stays
 * about layout and desktop-bridge wiring. Settings writes are orchestrated by
 * the SettingsPage itself and reported back through `onSettings`.
 */
export default function App() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [bridgeUnavailable, setBridgeUnavailable] = useState(false);

  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) {
      // Preload failed or we are running in a plain browser during UI work.
      setBridgeUnavailable(true);
      return;
    }

    let cancelled = false;

    void desktop.app.getInfo().then((value) => {
      if (!cancelled) setInfo(value);
    });
    void desktop.settings.get().then((value) => {
      if (!cancelled) setSettings(value);
    });

    // Any settings write anywhere (pages, profiles, chips) refreshes state
    // here — the contract's settingsChanged event exists for exactly this.
    const offSettings = desktop.on.settingsChanged((value) => setSettings(value));

    return () => {
      cancelled = true;
      offSettings();
    };
  }, []);

  const handleQuit = useCallback(() => {
    void window.desktop?.app.quit();
  }, []);

  // `settings.locale` is validated on the way out of the store; re-check
  // anyway since it crosses a process boundary before landing here.
  const locale = isSupportedLocale(settings?.locale) ? settings.locale : 'en';

  return (
    <I18nProvider locale={locale}>
      <Shell
        info={info}
        settings={settings}
        bridgeUnavailable={bridgeUnavailable}
        onSettings={setSettings}
        onQuit={handleQuit}
      />
    </I18nProvider>
  );
}

function Shell({
  info,
  settings,
  bridgeUnavailable,
  onSettings,
  onQuit,
}: {
  info: AppInfo | null;
  settings: AppSettings | null;
  bridgeUnavailable: boolean;
  onSettings: (next: AppSettings) => void;
  onQuit: () => void;
}) {
  const { t } = useI18n();
  const route = useRoute();
  const activeNav = navSectionFor(route);

  return (
    <div className={styles.shell}>
      <header className={styles.titlebar}>
        <div className={styles.brand}>
          <span className={styles.brandMark} aria-hidden="true" />
          <span className={styles.brandName}>{info?.name ?? 'NH Reader'}</span>
        </div>

        <div className={styles.titlebarActions}>
          <button type="button" className={styles.chromeButton} onClick={() => void window.desktop?.window.minimize()}>
            <span aria-hidden="true">–</span>
            <span className="visually-hidden">{t('window.minimize')}</span>
          </button>
          <button
            type="button"
            className={styles.chromeButton}
            onClick={() => void window.desktop?.window.maximize()}
          >
            <span aria-hidden="true">▢</span>
            <span className="visually-hidden">{t('window.maximize')}</span>
          </button>
          <button type="button" className={`${styles.chromeButton} ${styles.close}`} onClick={() => void window.desktop?.window.close()}>
            <span aria-hidden="true">✕</span>
            <span className="visually-hidden">{t('window.close')}</span>
          </button>
        </div>
      </header>

      <div className={styles.body}>
        <nav className={styles.sidebar} aria-label={t('nav.browse')}>
          <ul className={styles.navList}>
            <li>
              <button
                type="button"
                className={`${styles.navItem} ${activeNav === 'library' ? styles.navItemActive : ''}`}
                onClick={() => navigate({ name: 'library' })}
              >
                <span className={styles.navIcon} aria-hidden="true">◫</span>
                {t('nav.library')}
              </button>
            </li>
            <li>
              <button
                type="button"
                className={`${styles.navItem} ${activeNav === 'browse' ? styles.navItemActive : ''}`}
                onClick={() => navigate({ name: 'browse', view: { kind: 'popular' } })}
              >
                <span className={styles.navIcon} aria-hidden="true">⌕</span>
                {t('nav.browse')}
              </button>
            </li>
            <li>
              <button
                type="button"
                className={`${styles.navItem} ${activeNav === 'settings' ? styles.navItemActive : ''}`}
                onClick={() => navigate({ name: 'settings' })}
              >
                <span className={styles.navIcon} aria-hidden="true">⚙</span>
                {t('nav.settings')}
              </button>
            </li>
          </ul>
        </nav>

        <main className={styles.content}>
          {bridgeUnavailable ? (
            <section className={styles.notice}>
              <h1>{t('bridge.heading')}</h1>
              <p>{t('bridge.body')}</p>
            </section>
          ) : (
            <>
              <BossScreen />
              {route.name === 'library' ? <LibraryPage settings={settings} /> : null}
              {route.name === 'browse' ? <BrowsePage view={route.view} settings={settings} /> : null}
              {route.name === 'gallery' ? (
                <GalleryPage galleryId={route.galleryId} settings={settings} />
              ) : null}
              {route.name === 'reader' ? (
                <ReaderPage
                  galleryId={route.galleryId}
                  page={route.page}
                  offline={route.offline}
                  settings={settings}
                />
              ) : null}
              {route.name === 'settings' ? (
                <SettingsPage
                  info={info}
                  settings={settings}
                  onSettings={onSettings}
                  onQuit={onQuit}
                />
              ) : null}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

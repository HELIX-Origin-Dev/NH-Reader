import { useCallback, useEffect, useRef, useState } from 'react';
import { Maximize } from 'lucide-react';
import type { AppSettings } from '@shared/types';
import { useI18n } from '../i18n/I18nProvider';
import { navigateBackOrReplace, navigateReplace } from '../app/useRoute';
import { readerStepPage, readerVisiblePages } from '../app/readerPaging';
import styles from './reader.module.scss';
import { MirrorImage } from '../components/MirrorImage';

/**
 * Reader — single, double and webtoon modes with RTL, fit modes and preload.
 *
 * The route (`#/read/<id>/<page>?offline=1`) is the position of truth: every
 * page turn goes through `navigateReplace`, so deep links stay accurate and
 * Back exits the reader rather than replaying the session. Online pages come
 * from the gallery detail; offline pages come from the download's
 * `nh-local://` entries — identical shapes, one code path.
 *
 * Keyboard: ← → move by reading direction (mirrored for RTL), Space/PageDown
 * advance, Home/End jump, Escape returns to the gallery.
 */
interface ReaderPageProps {
  galleryId: number;
  page: number;
  offline: boolean;
  settings: AppSettings | null;
}

interface ReaderDoc {
  title: string;
  pages: string[];
}

export function ReaderPage({ galleryId, page, offline, settings }: ReaderPageProps) {
  const { t } = useI18n();
  const [doc, setDoc] = useState<ReaderDoc | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Map<number, HTMLImageElement>>(new Map());
  const [hudVisible, setHudVisible] = useState(true);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const swipedRef = useRef(false);
  const isAndroid =
    typeof document !== 'undefined' && document.documentElement.dataset.platform === 'android';

  const readerProp = settings?.reader;
  // HUD edits apply immediately from the update's own returned settings
  // (kept as a local override until the prop catches up via the
  // settingsChanged broadcast), so mode/fit/direction controls respond in
  // the same click instead of depending on the broadcast round-trip.
  const [readerOverride, setReaderOverride] = useState<AppSettings['reader'] | null>(null);
  const reader =
    readerOverride && JSON.stringify(readerOverride) !== JSON.stringify(readerProp)
      ? readerOverride
      : readerProp;
  const mode = reader?.mode ?? 'single';
  const direction = reader?.direction ?? 'ltr';
  const fit = reader?.fit ?? 'width';
  const preloadPages = reader?.preloadPages ?? 2;
  const numPages = doc?.pages.length ?? 0;

  // Clamp the route page into the document once it is known.
  useEffect(() => {
    if (numPages === 0) return;
    const clamped = Math.min(Math.max(1, page), numPages);
    if (clamped !== page) {
      navigateReplace({ name: 'reader', galleryId, page: clamped, offline });
    }
  }, [numPages, page, galleryId, offline]);

  // ── Document fetch (online gallery or offline download) ────────────────
  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop) return;
    let cancelled = false;
    setLoading(true);
    setError(false);

    void (async () => {
      try {
        const detail = offline
          ? await desktop.downloads.openOfflineGallery(galleryId)
          : await desktop.api.getGallery(galleryId);
        if (cancelled) return;
        if (!detail) {
          setError(true);
          setLoading(false);
          return;
        }
        setDoc({
          title: detail.title.english || detail.title.pretty,
          pages: detail.pages.map((p) => p.imageUrl ?? p.thumbUrl ?? ''),
        });
        setLoading(false);
      } catch {
        if (!cancelled) {
          setError(true);
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [galleryId, offline]);

  // ── History (powers "resume at page N" in the Library) ─────────────────
  useEffect(() => {
    const desktop = window.desktop;
    if (!desktop || !doc) return;
    const handle = setTimeout(() => {
      void desktop.library.recordHistory({
        galleryId,
        title: doc.title,
        thumbnailUrl: doc.pages[0] ?? '',
        numPages,
        lastPage: page,
      });
    }, 800);
    return () => clearTimeout(handle);
  }, [galleryId, doc, page, numPages]);

  // ── Preload the next pages the reader will actually want ──────────────
  useEffect(() => {
    if (!doc) return;
    for (let i = 1; i <= preloadPages; i += 1) {
      const url = doc.pages[page - 1 + i];
      if (url) {
        const img = new window.Image();
        img.src = url;
      }
    }
  }, [doc, page, preloadPages]);

  // ── Navigation (double-page pairs cover solo, then 2-3, 4-5, …) ───────
  // Pure pairing/stepping math lives in app/readerPaging.ts (unit-tested).
  const step = useCallback(
    (forward: boolean) => {
      if (numPages === 0) return;
      const next = readerStepPage(mode, page, numPages, forward);
      navigateReplace({ name: 'reader', galleryId, page: next, offline });
    },
    [mode, page, numPages, galleryId, offline]
  );

  // Reading direction decides which arrow advances.
  const advance = useCallback(() => step(direction !== 'rtl'), [step, direction]);

  // In-reader preference changes write through the same settings bridge the
  // Settings page uses; App listens for settingsChanged and re-renders.
  const patchReader = useCallback(
    (partial: Partial<NonNullable<AppSettings['reader']>>) => {
      if (!reader) return;
      const next = { ...reader, ...partial };
      setReaderOverride(next);
      void window.desktop?.settings
        .update({ reader: next })
        .then((saved) => setReaderOverride(saved.reader))
        .catch(() => setReaderOverride(null));
    },
    [reader]
  );

  const toggleFullscreen = useCallback(() => {
    try {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void document.documentElement.requestFullscreen();
    } catch {
      // Fullscreen unavailable (e.g. embedded webview) — reading continues.
    }
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLSelectElement ||
        event.target instanceof HTMLTextAreaElement
      )
        return;
      switch (event.key) {
        case 'ArrowRight':
        case 'd':
        case 'D':
          step(direction !== 'rtl');
          break;
        case 'ArrowLeft':
        case 'a':
        case 'A':
          step(direction === 'rtl');
          break;
        case '1':
          patchReader({ mode: 'single' });
          break;
        case '2':
          patchReader({ mode: 'double' });
          break;
        case '3':
          patchReader({ mode: 'webtoon' });
          break;
        case 'f':
        case 'F':
          toggleFullscreen();
          break;
        case ' ':
        case 'PageDown':
          step(direction !== 'rtl');
          break;
        case 'PageUp':
          step(direction === 'rtl');
          break;
        case 'Home':
          navigateReplace({ name: 'reader', galleryId, page: 1, offline });
          break;
        case 'End':
          navigateReplace({ name: 'reader', galleryId, page: numPages, offline });
          break;
        case 'Escape':
          navigateBackOrReplace({ name: 'gallery', galleryId });
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step, direction, galleryId, numPages, offline, patchReader, toggleFullscreen]);

  // ── Webtoon: continuous scroll, position tracked back into the route ──
  // The page value this tracking last wrote, so the scroll-into-view effect
  // below can tell scroll-derived changes (don't fight the user's scroll)
  // from navigation-derived ones (keyboard/progmatic jumps should move).
  const scrollDrivenPageRef = useRef<number | null>(null);

  useEffect(() => {
    if (mode !== 'webtoon' || !doc) return;
    const container = scrollerRef.current;
    if (!container) return;

    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        // Rect-relative geometry: img.offsetTop is relative to the nearest
        // positioned ancestor, which is not the scroll container — mixing
        // the two produced wrong page estimates while scrolling.
        const containerTop = container.getBoundingClientRect().top;
        const markerY = containerTop + container.clientHeight * 0.35;
        let current = 1;
        pageRefs.current.forEach((img, index) => {
          if (img.getBoundingClientRect().top <= markerY) current = index + 1;
        });
        if (current !== page) {
          scrollDrivenPageRef.current = current;
          navigateReplace({ name: 'reader', galleryId, page: current, offline });
        }
      });
    };

    container.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      container.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [mode, doc, page, galleryId, offline]);

  // Jump the viewport on navigation-derived page changes only (initial
  // entry, keyboard, scrubber). Scroll-derived changes already have the
  // viewport where the user put it — scrolling it again every crossing
  // made webtoon wig out.
  useEffect(() => {
    if (mode !== 'webtoon' || !doc) return;
    if (scrollDrivenPageRef.current === page) {
      scrollDrivenPageRef.current = null;
      return;
    }
    pageRefs.current.get(page)?.scrollIntoView({ block: 'start' });
  }, [mode, doc, page]);

  const backgroundClass =
    reader?.backgroundColor === 'black'
      ? styles.bgBlack
      : reader?.backgroundColor === 'slate'
        ? styles.bgSlate
        : styles.bgObsidian;

  const fitClass = fit === 'height' ? styles.fitHeight : fit === 'original' ? styles.fitOriginal : styles.fitWidth;
  const visiblePages = readerVisiblePages(mode, page, numPages);
  const pageLabel =
    mode === 'double' && visiblePages.length === 2
      ? `${visiblePages[0]}-${visiblePages[1]}`
      : String(page);

  return (
    <div className={`${styles.reader} ${backgroundClass}`}>
      <header className={`${styles.bar} ${hudVisible ? '' : styles.hudHidden}`}>
        <button
          type="button"
          className={styles.barButton}
          onClick={() => navigateBackOrReplace({ name: 'gallery', galleryId })}
        >
          {t('reader.backToGallery')}
        </button>
        <span className={styles.barTitle}>{doc?.title ?? ''}</span>

        <div className={styles.hudGroup}>
          <button
            type="button"
            data-testid="reader-mode-single"
            className={`${styles.barButton} ${mode === 'single' ? styles.barButtonActive : ''}`}
            onClick={() => patchReader({ mode: 'single' })}
          >
            {t('settings.reader.modeSingle')}
          </button>
          <button
            type="button"
            data-testid="reader-mode-double"
            className={`${styles.barButton} ${mode === 'double' ? styles.barButtonActive : ''}`}
            onClick={() => patchReader({ mode: 'double' })}
          >
            {t('settings.reader.modeDouble')}
          </button>
          <button
            type="button"
            data-testid="reader-mode-webtoon"
            className={`${styles.barButton} ${mode === 'webtoon' ? styles.barButtonActive : ''}`}
            onClick={() => patchReader({ mode: 'webtoon' })}
          >
            {t('settings.reader.modeWebtoon')}
          </button>
          <button
            type="button"
            data-testid="reader-direction"
            className={styles.barButton}
            onClick={() => patchReader({ direction: direction === 'rtl' ? 'ltr' : 'rtl' })}
          >
            {t(direction === 'rtl' ? 'settings.reader.directionRtl' : 'settings.reader.directionLtr')}
          </button>
          <select
            data-testid="reader-fit"
            className={styles.barSelect}
            value={fit}
            aria-label={t('settings.reader.fit')}
            onChange={(event) => patchReader({ fit: event.target.value as typeof fit })}
          >
            <option value="width">{t('settings.reader.fitWidth')}</option>
            <option value="height">{t('settings.reader.fitHeight')}</option>
            <option value="original">{t('settings.reader.fitOriginal')}</option>
          </select>
          {!isAndroid ? (
            <button
              type="button"
              data-testid="reader-fullscreen"
              className={styles.barButton}
              aria-label={t('reader.fullscreen')}
              title={t('reader.fullscreen')}
              onClick={toggleFullscreen}
            >
              <Maximize size={16} aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <span className={styles.barPage}>
          {pageLabel} / {numPages || '—'}
        </span>
      </header>

      {loading ? <p className={styles.notice}>{t('browse.loading')}</p> : null}
      {error ? <p className={styles.notice}>{t('browse.error')}</p> : null}

      {doc ? (
        <div
          ref={scrollerRef}
          className={styles.canvas}
          data-mode={mode}
          onClick={
            mode === 'webtoon'
              ? () => setHudVisible((visible) => !visible)
              : undefined
          }
        >
          {mode === 'webtoon' ? (
            doc.pages.map((url, index) => (
              <MirrorImage
                key={index}
                ref={(img) => {
                  if (img) pageRefs.current.set(index + 1, img);
                  else pageRefs.current.delete(index + 1);
                }}
                className={styles.webtoonPage}
                src={url}
                galleryId={galleryId}
                kind="image"
                alt=""
                loading={index < 2 ? 'eager' : 'lazy'}
              />
            ))
          ) : (
            <div
              className={`${styles.spread} ${direction === 'rtl' ? styles.spreadRtl : ''}`}
              onTouchStart={(event) => {
                if (event.touches.length !== 1) {
                  touchStartRef.current = null;
                  return;
                }
                const touch = event.touches[0];
                touchStartRef.current = { x: touch.clientX, y: touch.clientY };
              }}
              onTouchEnd={(event) => {
                const start = touchStartRef.current;
                touchStartRef.current = null;
                if (!start || event.changedTouches.length !== 1) return;
                const touch = event.changedTouches[0];
                const dx = touch.clientX - start.x;
                const dy = touch.clientY - start.y;
                if (Math.abs(dx) >= 48 && Math.abs(dy) < 40) {
                  swipedRef.current = true;
                  window.setTimeout(() => {
                    swipedRef.current = false;
                  }, 300);
                  // Swipe left advances in LTR (mirrored in RTL).
                  step(dx < 0 ? direction !== 'rtl' : direction === 'rtl');
                }
              }}
              onClick={(event) => {
                if (swipedRef.current) return;
                const rect = event.currentTarget.getBoundingClientRect();
                const ratio = rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0.5;
                if (ratio < 0.28) {
                  step(direction === 'rtl');
                } else if (ratio > 0.72) {
                  step(direction !== 'rtl');
                } else {
                  setHudVisible((visible) => !visible);
                }
              }}
            >
              {visiblePages.map((n) => (
                <MirrorImage
                  key={n}
                  className={`${styles.page} ${fitClass}`}
                  src={doc.pages[n - 1]}
                  galleryId={galleryId}
                  kind="image"
                  alt=""
                  draggable={false}
                />
              ))}
            </div>
          )}
        </div>
      ) : null}

      {mode !== 'webtoon' && doc ? (
        <nav className={`${styles.controls} ${hudVisible ? '' : styles.hudHidden}`}>
          <button type="button" className={styles.barButton} onClick={() => step(false)}>
            {t('browse.prev')}
          </button>
          <input
            type="range"
            className={styles.scrubber}
            min={1}
            max={numPages || 1}
            value={page}
            aria-label={pageLabel}
            onChange={(event) =>
              navigateReplace({
                name: 'reader',
                galleryId,
                page: Number(event.target.value),
                offline,
              })
            }
          />
          {reader?.showPageNumbers ? <span className={styles.barPage}>{pageLabel}</span> : null}
          <button type="button" className={styles.barButton} onClick={advance}>
            {t('browse.next')}
          </button>
        </nav>
      ) : null}
    </div>
  );
}

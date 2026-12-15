import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppSettings } from '@shared/types';
import { useI18n } from '../i18n/I18nProvider';
import { navigate, navigateReplace } from '../app/useRoute';
import styles from './reader.module.scss';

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

  const reader = settings?.reader;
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
  const pairStart = useMemo(() => {
    if (mode !== 'double' || page === 1) return page;
    return page % 2 === 0 ? page : page - 1;
  }, [mode, page]);

  const step = useCallback(
    (forward: boolean) => {
      if (numPages === 0) return;
      let next: number;
      if (mode === 'double') {
        if (forward) {
          next = pairStart === 1 ? 2 : pairStart + 2;
        } else {
          next = pairStart <= 2 ? 1 : pairStart - 2;
        }
      } else {
        next = forward ? page + 1 : page - 1;
      }
      next = Math.min(Math.max(1, next), numPages);
      navigateReplace({ name: 'reader', galleryId, page: next, offline });
    },
    [mode, pairStart, page, numPages, galleryId, offline]
  );

  // Reading direction decides which arrow advances.
  const advance = useCallback(() => step(direction !== 'rtl'), [step, direction]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement) return;
      switch (event.key) {
        case 'ArrowRight':
          step(direction !== 'rtl');
          break;
        case 'ArrowLeft':
          step(direction === 'rtl');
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
          navigate({ name: 'gallery', galleryId });
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step, direction, galleryId, numPages, offline]);

  // ── Webtoon: continuous scroll, position tracked back into the route ──
  useEffect(() => {
    if (mode !== 'webtoon' || !doc) return;
    const container = scrollerRef.current;
    if (!container) return;

    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const marker = container.scrollTop + container.clientHeight * 0.35;
        let current = 1;
        pageRefs.current.forEach((img, index) => {
          if (img.offsetTop <= marker) current = index + 1;
        });
        if (current !== page) {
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

  // Keep the viewport on the current page (single/double jumps, webtoon nav).
  useEffect(() => {
    if (mode === 'webtoon' && doc) {
      pageRefs.current.get(page)?.scrollIntoView({ block: 'start' });
    }
  }, [mode, doc, page]);

  const backgroundClass =
    reader?.backgroundColor === 'black'
      ? styles.bgBlack
      : reader?.backgroundColor === 'slate'
        ? styles.bgSlate
        : styles.bgObsidian;

  const fitClass = fit === 'height' ? styles.fitHeight : fit === 'original' ? styles.fitOriginal : styles.fitWidth;
  const visiblePages = mode === 'double' ? (pairStart === 1 ? [1] : [pairStart, pairStart + 1]) : [page];
  const pageLabel =
    mode === 'double' && visiblePages.length === 2
      ? `${visiblePages[0]}-${visiblePages[1]}`
      : String(page);

  return (
    <div className={`${styles.reader} ${backgroundClass}`}>
      <header className={styles.bar}>
        <button
          type="button"
          className={styles.barButton}
          onClick={() => navigate({ name: 'gallery', galleryId })}
        >
          {t('reader.backToGallery')}
        </button>
        <span className={styles.barTitle}>{doc?.title ?? ''}</span>
        <span className={styles.barPage}>
          {pageLabel} / {numPages || '—'}
        </span>
      </header>

      {loading ? <p className={styles.notice}>{t('browse.loading')}</p> : null}
      {error ? <p className={styles.notice}>{t('browse.error')}</p> : null}

      {doc ? (
        <div ref={scrollerRef} className={styles.canvas} data-mode={mode}>
          {mode === 'webtoon' ? (
            doc.pages.map((url, index) => (
              <img
                key={index}
                ref={(img) => {
                  if (img) pageRefs.current.set(index + 1, img);
                  else pageRefs.current.delete(index + 1);
                }}
                className={styles.webtoonPage}
                src={url}
                alt=""
                loading={index < 2 ? 'eager' : 'lazy'}
              />
            ))
          ) : (
            <div
              className={`${styles.spread} ${direction === 'rtl' ? styles.spreadRtl : ''}`}
              onClick={(event) => {
                // Click left half goes back in reading order — mirrored in RTL.
                const rect = event.currentTarget.getBoundingClientRect();
                const onLeft = event.clientX - rect.left < rect.width / 2;
                step(onLeft === (direction !== 'rtl'));
              }}
            >
              {visiblePages.map((n) => (
                <img
                  key={n}
                  className={`${styles.page} ${fitClass}`}
                  src={doc.pages[n - 1]}
                  alt=""
                  draggable={false}
                />
              ))}
            </div>
          )}
        </div>
      ) : null}

      {mode !== 'webtoon' && doc ? (
        <nav className={styles.controls}>
          <button type="button" className={styles.barButton} onClick={() => step(false)}>
            {t('browse.prev')}
          </button>
          {reader?.showPageNumbers ? <span className={styles.barPage}>{pageLabel}</span> : null}
          <button type="button" className={styles.barButton} onClick={advance}>
            {t('browse.next')}
          </button>
        </nav>
      ) : null}
    </div>
  );
}

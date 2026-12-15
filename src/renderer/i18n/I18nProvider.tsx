/**
 * Locale context and document direction.
 *
 * Everything that reads the locale reads it from here — pages call
 * `useI18n().t`. The provider also sets `document.documentElement.lang` and
 * `dir`, which is what actually mirrors the layout for RTL: flexbox, grid and
 * CSS logical properties follow `dir` automatically, so RTL support is a
 * property of writing styles correctly, not of branching in components.
 */
import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { isRtlLocale, type SupportedLocale } from '@shared/types';
import { makeT, type TFunction } from './index';

export interface I18n {
  locale: SupportedLocale;
  isRtl: boolean;
  t: TFunction;
}

const I18nContext = createContext<I18n>({
  locale: 'en',
  isRtl: false,
  t: makeT('en'),
});

export function I18nProvider({
  locale,
  children,
}: {
  locale: SupportedLocale;
  children: ReactNode;
}) {
  const isRtl = isRtlLocale(locale);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = isRtl ? 'rtl' : 'ltr';
  }, [locale, isRtl]);

  const value = useMemo<I18n>(() => ({ locale, isRtl, t: makeT(locale) }), [locale, isRtl]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  return useContext(I18nContext);
}

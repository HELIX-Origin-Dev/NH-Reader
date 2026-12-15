/**
 * Message registry and translation.
 *
 * Structure (deliberate): **one file per locale** under `locales/`, keyed by
 * message id, typed against `Messages` so every locale must implement every
 * key. This module is the only place that imports them all.
 *
 * Localisation, not translation: values may be a plain string **or plural
 * forms**, selected with `Intl.PluralRules` — the platform's CLDR data knows
 * that Czech has one/few/many, Arabic has six categories, Japanese has one.
 * A message with a `{count}` parameter should use plural forms; the i18n test
 * requires every locale to implement every category its language has.
 *
 * The locale set is not global — it is whatever the site behind the app
 * supports (see `SUPPORTED_LOCALES` in `@shared/types`).
 */
import type { SupportedLocale } from '@shared/types';
import { en, type MessageKey, type MessageValue, type Messages } from './locales/en';
import { ja } from './locales/ja';
import { zhCN } from './locales/zh-CN';
import { zhTW } from './locales/zh-TW';
import { uk } from './locales/uk';
import { ar } from './locales/ar';
import { he } from './locales/he';
import { tr } from './locales/tr';
import { cs } from './locales/cs';
import { el } from './locales/el';
import { ro } from './locales/ro';
import { km } from './locales/km';

export type { MessageKey, MessageValue, Messages };

export const LOCALE_MESSAGES: Record<SupportedLocale, Messages> = {
  en,
  ja,
  'zh-CN': zhCN,
  'zh-TW': zhTW,
  uk,
  ar,
  he,
  tr,
  cs,
  el,
  ro,
  km,
};

export type TFunction = (key: MessageKey, params?: Record<string, string | number>) => string;

/**
 * Display label for a locale code in pickers: the language's own name
 * for itself (autonym, from CLDR via `Intl.DisplayNames`) plus the
 * code when they differ, e.g. `日本語 (ja)`. Falls back to the bare
 * code on runtimes without DisplayNames data.
 */
export function localeLabel(code: SupportedLocale): string {
  try {
    const autonym = new Intl.DisplayNames([code], { type: 'language' }).of(code);
    if (!autonym || autonym === code) return code;
    return `${autonym} (${code})`;
  } catch {
    return code;
  }
}

/** Replace `{name}` tokens. Unknown tokens survive untouched. */
export function interpolate(
  template: string,
  params?: Record<string, string | number>
): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
  );
}

/** Pick the plural form for a count using CLDR rules for the locale. */
export function selectPlural(
  forms: Record<string, string | undefined> & { other: string },
  count: number,
  locale: SupportedLocale
): string {
  const category = new Intl.PluralRules(locale).select(count);
  return forms[category] ?? forms.other;
}

/**
 * A translator bound to one locale. Typed keys make missing entries
 * unreachable; the English fallback exists for forward compatibility when a
 * locale file lags behind a new key.
 */
export function makeT(locale: SupportedLocale): TFunction {
  const messages = LOCALE_MESSAGES[locale] ?? en;
  return (key, params) => {
    const value = (messages[key] ?? en[key]) as MessageValue | undefined;
    const template =
      value === undefined
        ? String(key)
        : typeof value === 'string'
          ? value
          : selectPlural(value, Number(params?.count ?? 0), locale);
    return interpolate(template, params);
  };
}

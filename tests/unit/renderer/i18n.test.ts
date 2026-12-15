import { describe, expect, it } from 'vitest';

import {
  RTL_LOCALES,
  SUPPORTED_LOCALES,
  isRtlLocale,
  type SupportedLocale,
} from '../../../src/shared/types';
import {
  LOCALE_MESSAGES,
  interpolate,
  localeLabel,
  makeT,
  selectPlural,
  type MessageValue,
} from '../../../src/renderer/i18n';
import { en, type MessageKey } from '../../../src/renderer/i18n/locales/en';

describe('localeLabel', () => {
  it('labels every supported locale with its autonym and code', () => {
    for (const code of SUPPORTED_LOCALES) {
      const label = localeLabel(code);
      expect(label).toContain(code);
      expect(label.length).toBeGreaterThan(code.length);
    }
  });

  it('distinguishes the Chinese variants by autonym', () => {
    expect(localeLabel('zh-CN')).not.toBe(localeLabel('zh-TW'));
  });
});

function isPluralForms(value: MessageValue): value is Exclude<MessageValue, string> {
  return typeof value === 'object';
}

function placeholders(template: string): string[] {
  return [...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
}

/** Every concrete string in a message — one, or one per plural form. */
function allForms(value: MessageValue): string[] {
  return isPluralForms(value)
    ? Object.values(value).filter((form): form is string => Boolean(form))
    : [value];
}

describe('locale registry', () => {
  it('covers exactly the locales the site supports', () => {
    expect(Object.keys(LOCALE_MESSAGES).sort()).toEqual([...SUPPORTED_LOCALES].sort());
  });

  it('implements every message key in every locale', () => {
    const enKeys = Object.keys(en).sort();
    for (const locale of SUPPORTED_LOCALES) {
      const keys = Object.keys(LOCALE_MESSAGES[locale]).sort();
      expect(keys, `locale ${locale}`).toEqual(enKeys);
    }
  });

  it('keeps every translation non-empty, including plural forms', () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const [key, value] of Object.entries(LOCALE_MESSAGES[locale])) {
        for (const form of allForms(value as MessageValue)) {
          expect(form.trim().length, `${locale}/${key}`).toBeGreaterThan(0);
        }
      }
    }
  });

  it('preserves {placeholder} tokens in every translation', () => {
    // Union across plural forms: natural forms like Arabic's dual "صفحتان"
    // legitimately drop the numeral, while other forms carry {count}.
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of Object.keys(en) as MessageKey[]) {
        const expected = [...new Set(allForms(en[key]).flatMap(placeholders))].sort();
        const actual = [
          ...new Set(allForms(LOCALE_MESSAGES[locale][key]).flatMap(placeholders)),
        ].sort();
        expect(actual, `${locale}/${key}`).toEqual(expected);
      }
    }
  });
});

describe('plurals — localisation is not translation', () => {
  it('implements every plural category the language has', () => {
    // The categories come from CLDR via Intl — Czech needs one/few/many,
    // Arabic six (incl. dual), Japanese only "other". A locale that copied
    // English's two forms would fail here.
    for (const locale of SUPPORTED_LOCALES) {
      const categories = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
      for (const key of Object.keys(en) as MessageKey[]) {
        if (!isPluralForms(en[key])) continue;
        const value = LOCALE_MESSAGES[locale][key];
        if (!isPluralForms(value)) {
          throw new Error(`${locale}/${key} must use plural forms`);
        }
        for (const category of categories) {
          expect(value[category], `${locale}/${key} is missing '${category}'`).toBeDefined();
        }
      }
    }
  });

  it('selects the grammatical form per locale', () => {
    expect(makeT('en')('library.pageCount', { count: 1 })).toBe('1 page');
    expect(makeT('en')('library.pageCount', { count: 2 })).toBe('2 pages');
    expect(makeT('cs')('library.pageCount', { count: 1 })).toBe('1 strana');
    expect(makeT('cs')('library.pageCount', { count: 3 })).toBe('3 strany');
    expect(makeT('cs')('library.pageCount', { count: 5 })).toBe('5 stran');
    expect(makeT('ar')('library.pageCount', { count: 2 })).toBe('صفحتان');
    expect(makeT('ja')('library.pageCount', { count: 1 })).toBe('1 ページ');
    expect(makeT('ro')('library.collections.itemCount', { count: 1 })).toBe('1 element');
    expect(makeT('ro')('library.collections.itemCount', { count: 7 })).toBe('7 elemente');
    expect(makeT('ro')('library.collections.itemCount', { count: 25 })).toBe('25 de elemente');
  });

  it('falls back to "other" when a form is absent', () => {
    expect(selectPlural({ other: 'many things' }, 1, 'en')).toBe('many things');
    expect(selectPlural({ one: 'one thing', other: 'many things' }, 1, 'en')).toBe('one thing');
  });
});

describe('interpolate', () => {
  it('substitutes named parameters', () => {
    expect(interpolate('Gallery {id}, page {page}', { id: 7, page: 3 })).toBe(
      'Gallery 7, page 3'
    );
  });

  it('leaves unknown tokens untouched', () => {
    expect(interpolate('Hello {name}', {})).toBe('Hello {name}');
    expect(interpolate('Hello {name}')).toBe('Hello {name}');
  });

  it('substitutes repeated tokens', () => {
    expect(interpolate('{id} and {id}', { id: 1 })).toBe('1 and 1');
  });
});

describe('makeT', () => {
  it('translates in the requested locale', () => {
    expect(makeT('en')('nav.library')).toBe('Library');
    expect(makeT('ja')('nav.library')).toBe('ライブラリ');
    expect(makeT('ar')('nav.library')).toBe('المكتبة');
    expect(makeT('km')('nav.library')).toBe('បណ្ណាល័យ');
  });

  it('interpolates parameters', () => {
    expect(makeT('en')('gallery.title', { id: 42 })).toBe('Gallery 42');
    expect(makeT('ja')('gallery.title', { id: 42 })).toBe('ギャラリー 42');
  });

  it('falls back to English for keys a locale does not have yet', () => {
    // Typed keys make this unreachable from app code; the fallback exists for
    // dynamic keys and locales lagging a new message.
    const original = LOCALE_MESSAGES.ro;
    const incomplete: Record<string, MessageValue> = { ...original };
    delete incomplete['nav.library']; // simulate a locale file one key behind
    LOCALE_MESSAGES.ro = incomplete as typeof original;
    try {
      expect(makeT('ro')('nav.library')).toBe('Library'); // English text
      expect(makeT('ro')('nav.browse')).toBe(original['nav.browse']); // rest intact
    } finally {
      LOCALE_MESSAGES.ro = original;
    }

    expect(makeT('ro')('not.a.real.key' as MessageKey)).toBe('not.a.real.key');
  });
});

describe('RTL', () => {
  it('marks exactly the right locales as RTL', () => {
    expect([...RTL_LOCALES].sort()).toEqual(['ar', 'he']);
    expect(isRtlLocale('ar')).toBe(true);
    expect(isRtlLocale('he')).toBe(true);
    for (const locale of SUPPORTED_LOCALES as readonly SupportedLocale[]) {
      if (locale === 'ar' || locale === 'he') continue;
      expect(isRtlLocale(locale), locale).toBe(false);
    }
  });
});

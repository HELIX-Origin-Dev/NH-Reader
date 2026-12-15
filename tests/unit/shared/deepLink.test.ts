import { describe, expect, it } from 'vitest';
import { parseDeepLink } from '../../../src/shared/deepLink';

describe('parseDeepLink — nhentai.net URLs', () => {
  it('parses gallery URLs', () => {
    expect(parseDeepLink('https://nhentai.net/g/177013/')).toEqual({ kind: 'gallery', galleryId: 177013 });
    expect(parseDeepLink('https://nhentai.net/g/177013')).toEqual({ kind: 'gallery', galleryId: 177013 });
    expect(parseDeepLink('nhentai.net/g/42')).toEqual({ kind: 'gallery', galleryId: 42 });
    expect(parseDeepLink('www.nhentai.net/g/42/2')).toEqual({ kind: 'gallery', galleryId: 42 });
  });

  it('parses tag URLs as slugs', () => {
    expect(parseDeepLink('https://nhentai.net/tag/big-breasts/')).toEqual({
      kind: 'tagSlug',
      slug: 'big-breasts',
    });
  });

  it('parses search URLs', () => {
    expect(parseDeepLink('https://nhentai.net/search/big%20breasts')).toEqual({
      kind: 'search',
      query: 'big breasts',
    });
    expect(parseDeepLink('https://nhentai.net/search/?q=big+breasts')).toEqual({
      kind: 'search',
      query: 'big breasts',
    });
  });

  it('rejects other hosts, look-alikes and junk', () => {
    expect(parseDeepLink('https://nhentai.net.evil.example/g/1')).toBeNull();
    expect(parseDeepLink('https://example.com/g/1')).toBeNull();
    expect(parseDeepLink('https://nhentai.net/g/abc')).toBeNull();
    expect(parseDeepLink('https://nhentai.net/g/0')).toBeNull();
    expect(parseDeepLink('not a url')).toBeNull();
    expect(parseDeepLink('')).toBeNull();
    expect(parseDeepLink('12345')).toBeNull();
  });
});

describe('parseDeepLink — nhreader:// scheme', () => {
  it('parses gallery, tag and search deep links', () => {
    expect(parseDeepLink('nhreader://g/99')).toEqual({ kind: 'gallery', galleryId: 99 });
    expect(parseDeepLink('nhreader:g/99')).toEqual({ kind: 'gallery', galleryId: 99 });
    expect(parseDeepLink('nhreader://tag/123')).toEqual({ kind: 'tagSlug', slug: '123' });
    expect(parseDeepLink('nhreader://search?q=big+breasts')).toEqual({
      kind: 'search',
      query: 'big breasts',
    });
  });

  it('rejects malformed scheme links', () => {
    expect(parseDeepLink('nhreader://unknown/1')).toBeNull();
    expect(parseDeepLink('nhreader://g/abc')).toBeNull();
  });
});

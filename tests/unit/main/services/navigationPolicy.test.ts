import { describe, expect, it } from 'vitest';
import {
  isAllowedNavigation,
  shouldOpenExternal,
} from '../../../../src/main/services/navigationPolicy';

const DEV = 'http://localhost:5174';

describe('isAllowedNavigation', () => {
  it('allows the blank page and empty urls', () => {
    expect(isAllowedNavigation('about:blank', DEV)).toBe(true);
    expect(isAllowedNavigation('', DEV)).toBe(true);
  });

  it('allows local app surfaces', () => {
    expect(isAllowedNavigation('file:///app/dist/index.html', null)).toBe(true);
    expect(isAllowedNavigation('nh-local://page/123/1.jpg', null)).toBe(true);
    expect(isAllowedNavigation('data:text/html,hi', null)).toBe(true);
    expect(isAllowedNavigation('blob:https://example.com/uuid', null)).toBe(true);
  });

  it('allows the dev server origin (exact match)', () => {
    expect(isAllowedNavigation('http://localhost:5174/', DEV)).toBe(true);
    expect(isAllowedNavigation('http://localhost:5174/some/route', DEV)).toBe(true);
  });

  it('rejects external sites and dev-origin look-alikes', () => {
    expect(isAllowedNavigation('https://nhentai.net/', DEV)).toBe(false);
    expect(isAllowedNavigation('http://localhost:5174.evil.example/', DEV)).toBe(false);
    expect(isAllowedNavigation('http://localhost:5175/', DEV)).toBe(false);
    expect(isAllowedNavigation('https://example.com/', null)).toBe(false);
  });

  it('rejects unparsable urls', () => {
    expect(isAllowedNavigation('http://[invalid', DEV)).toBe(false);
    expect(isAllowedNavigation('javascript:alert(1)', DEV)).toBe(false);
  });
});

describe('shouldOpenExternal', () => {
  it('opens only http(s) in the OS browser', () => {
    expect(shouldOpenExternal('https://example.com/x')).toBe(true);
    expect(shouldOpenExternal('http://example.com/x')).toBe(true);
    expect(shouldOpenExternal('file:///etc/passwd')).toBe(false);
    expect(shouldOpenExternal('javascript:alert(1)')).toBe(false);
    expect(shouldOpenExternal('nh-local://page/1/1.jpg')).toBe(false);
  });
});

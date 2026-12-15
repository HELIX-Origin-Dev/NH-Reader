import { describe, expect, it } from 'vitest';
import { createScrollMemory, shouldSaveScroll } from '../../../src/renderer/app/scrollMemory';

describe('createScrollMemory', () => {
  it('round-trips positions per hash', () => {
    const mem = createScrollMemory();
    expect(mem.has('#/discover')).toBe(false);
    expect(mem.targetFor('#/discover')).toBe(0);
    mem.save('#/discover', 334);
    expect(mem.has('#/discover')).toBe(true);
    expect(mem.targetFor('#/discover')).toBe(334);
    expect(mem.targetFor('#/gallery/1')).toBe(0);
  });

  it('ignores empty hashes and overwrites with newer positions', () => {
    const mem = createScrollMemory();
    mem.save('', 500);
    expect(mem.has('')).toBe(false);
    mem.save('#/a', 100);
    mem.save('#/a', 250);
    expect(mem.targetFor('#/a')).toBe(250);
  });
});

describe('shouldSaveScroll', () => {
  it('saves during ordinary scrolling on the current hash', () => {
    expect(
      shouldSaveScroll({ key: '#/discover', locationHash: '#/discover', restoringHash: null })
    ).toBe(true);
  });

  it('rejects saves after navigation moved on (clamp events)', () => {
    expect(
      shouldSaveScroll({ key: '#/discover', locationHash: '#/gallery/1', restoringHash: null })
    ).toBe(false);
  });

  it('rejects saves while a restore for that hash is pending', () => {
    expect(
      shouldSaveScroll({ key: '#/discover', locationHash: '#/discover', restoringHash: '#/discover' })
    ).toBe(false);
  });

  it('allows saves for other hashes while a restore is pending elsewhere', () => {
    expect(
      shouldSaveScroll({ key: '#/gallery/1', locationHash: '#/gallery/1', restoringHash: '#/discover' })
    ).toBe(true);
  });

  it('rejects empty keys', () => {
    expect(shouldSaveScroll({ key: '', locationHash: '', restoringHash: null })).toBe(false);
  });
});

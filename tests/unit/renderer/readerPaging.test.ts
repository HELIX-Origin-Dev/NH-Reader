import { describe, expect, it } from 'vitest';
import {
  readerPairStart,
  readerStepPage,
  readerVisiblePages,
} from '../../../src/renderer/app/readerPaging';

describe('readerPairStart', () => {
  it('keeps the cover page solo, then pairs 2-3, 4-5…', () => {
    expect(readerPairStart('double', 1)).toBe(1);
    expect(readerPairStart('double', 2)).toBe(2);
    expect(readerPairStart('double', 3)).toBe(2);
    expect(readerPairStart('double', 4)).toBe(4);
    expect(readerPairStart('double', 5)).toBe(4);
    expect(readerPairStart('double', 37)).toBe(36);
  });

  it('is the identity outside double mode', () => {
    expect(readerPairStart('single', 7)).toBe(7);
    expect(readerPairStart('webtoon', 7)).toBe(7);
  });
});

describe('readerVisiblePages', () => {
  it('shows the solo cover, then full pairs', () => {
    expect(readerVisiblePages('double', 1, 10)).toEqual([1]);
    expect(readerVisiblePages('double', 2, 10)).toEqual([2, 3]);
    expect(readerVisiblePages('double', 3, 10)).toEqual([2, 3]);
  });

  it('clamps the trailing pair to the document length', () => {
    expect(readerVisiblePages('double', 10, 10)).toEqual([10]);
    expect(readerVisiblePages('double', 9, 10)).toEqual([8, 9]);
  });

  it('shows just the current page in single/webtoon modes', () => {
    expect(readerVisiblePages('single', 5, 10)).toEqual([5]);
    expect(readerVisiblePages('webtoon', 5, 10)).toEqual([5]);
  });
});

describe('readerStepPage', () => {
  it('steps by one in single mode and clamps at both ends', () => {
    expect(readerStepPage('single', 1, 10, true)).toBe(2);
    expect(readerStepPage('single', 1, 10, false)).toBe(1);
    expect(readerStepPage('single', 10, 10, true)).toBe(10);
    expect(readerStepPage('single', 5, 10, false)).toBe(4);
  });

  it('moves by whole spreads in double mode', () => {
    expect(readerStepPage('double', 1, 10, true)).toBe(2);
    expect(readerStepPage('double', 2, 10, true)).toBe(4);
    expect(readerStepPage('double', 3, 10, true)).toBe(4);
    expect(readerStepPage('double', 4, 10, false)).toBe(2);
    expect(readerStepPage('double', 3, 10, false)).toBe(1);
    expect(readerStepPage('double', 2, 10, false)).toBe(1);
    expect(readerStepPage('double', 1, 10, false)).toBe(1);
  });

  it('clamps double-mode steps at the last page', () => {
    expect(readerStepPage('double', 10, 10, true)).toBe(10);
    expect(readerStepPage('double', 9, 10, true)).toBe(10);
  });

  it('steps by one in webtoon mode (keyboard nav)', () => {
    expect(readerStepPage('webtoon', 3, 10, true)).toBe(4);
    expect(readerStepPage('webtoon', 3, 10, false)).toBe(2);
  });
});

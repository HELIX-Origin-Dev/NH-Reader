import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  clampWindowGeometry,
} from '../../../../src/main/services/windowSizing';

describe('clampWindowGeometry', () => {
  it('passes defaults through on roomy displays (incl. 4K)', () => {
    expect(clampWindowGeometry({ width: 3840, height: 2160 })).toEqual({
      width: DEFAULT_WINDOW_WIDTH,
      height: DEFAULT_WINDOW_HEIGHT,
      minWidth: MIN_WINDOW_WIDTH,
      minHeight: MIN_WINDOW_HEIGHT,
    });
    expect(clampWindowGeometry({ width: 1920, height: 1080 }).width).toBe(1280);
  });

  it('clamps to a scaled small workspace (1366×768 @150% ≈ 910×512 DIP)', () => {
    expect(clampWindowGeometry({ width: 910, height: 512 })).toEqual({
      width: 910,
      height: 512,
      minWidth: 910,
      minHeight: 512,
    });
  });

  it('never exceeds tiny work areas and floors degenerate input', () => {
    const geo = clampWindowGeometry({ width: 640, height: 360 });
    expect(geo.width).toBe(640);
    expect(geo.minWidth).toBe(640);
    expect(geo.minHeight).toBe(360);
    expect(clampWindowGeometry({ width: 0, height: 0 }).width).toBe(320);
    expect(clampWindowGeometry({ width: 0, height: 0 }).height).toBe(200);
  });

  it('floors fractional DIP sizes from the display API', () => {
    expect(clampWindowGeometry({ width: 910.9, height: 511.2 }).width).toBe(910);
  });
});

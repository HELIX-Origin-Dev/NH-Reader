import { describe, expect, it } from 'vitest';
import { windowControlLayout } from '../../../src/renderer/app/windowControls';

describe('windowControlLayout', () => {
  it('uses custom flush-right controls on Windows', () => {
    expect(windowControlLayout('win32')).toEqual({
      kind: 'custom',
      side: 'right',
      order: ['minimize', 'maximize', 'close'],
    });
  });

  it('uses custom flush-right controls on Linux', () => {
    expect(windowControlLayout('linux')).toEqual({
      kind: 'custom',
      side: 'right',
      order: ['minimize', 'maximize', 'close'],
    });
  });

  it('uses the OS-provided buttons on macOS (renders none)', () => {
    expect(windowControlLayout('darwin')).toEqual({ kind: 'native' });
    expect(windowControlLayout('darwin', 'native')).toEqual({ kind: 'native' });
  });

  it('honours an adapter-reported native decision on any platform', () => {
    expect(windowControlLayout('linux', 'native')).toEqual({ kind: 'native' });
    expect(windowControlLayout('win32', 'native')).toEqual({ kind: 'native' });
  });

  it('falls back to custom right-side controls for unknown platforms', () => {
    const fallback = {
      kind: 'custom',
      side: 'right',
      order: ['minimize', 'maximize', 'close'],
    } as const;
    expect(windowControlLayout(undefined)).toEqual(fallback);
    expect(windowControlLayout(null)).toEqual(fallback);
    expect(windowControlLayout('freebsd')).toEqual(fallback);
  });
});

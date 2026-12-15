import { afterEach, describe, expect, it } from 'vitest';
import path from 'node:path';

import {
  getPlatform,
  platformIdFor,
  setPlatformAdapter,
  MAX_FILENAME_BYTES,
  portableFileName,
  truncateUtf8,
} from '../../../src/main/platform';
import { MacAdapter } from '../../../src/main/platform/macos';
import { LinuxAdapter } from '../../../src/main/platform/linux';
import { WindowsAdapter } from '../../../src/main/platform/windows';

afterEach(() => {
  // Always restore the real adapter — a leaked override would make later
  // suites think they are on a different OS.
  setPlatformAdapter(null);
});

const windows = new WindowsAdapter();
const macos = new MacAdapter();
const linux = new LinuxAdapter();

// ── Platform selection ───────────────────────────────────────────────────

describe('platformIdFor', () => {
  it.each([
    ['win32', 'windows'],
    ['darwin', 'macos'],
    ['linux', 'linux'],
  ] as const)('maps %s to %s', (input, expected) => {
    expect(platformIdFor(input)).toBe(expected);
  });

  it('throws for an unsupported platform rather than guessing', () => {
    expect(() => platformIdFor('aix')).toThrow('Unsupported platform');
    expect(() => platformIdFor('sunos')).toThrow('Unsupported platform');
  });
});

describe('getPlatform', () => {
  it('returns a cached adapter for the current platform', () => {
    expect(getPlatform().id).toBe(platformIdFor(process.platform));
    expect(getPlatform()).toBe(getPlatform()); // same instance
  });

  it('can be overridden for tests and restored afterwards', () => {
    setPlatformAdapter(windows);
    expect(getPlatform().id).toBe('windows');

    setPlatformAdapter(null);
    expect(getPlatform().id).toBe(platformIdFor(process.platform));
  });
});

// ── Windows ──────────────────────────────────────────────────────────────

describe('WindowsAdapter filename rules', () => {
  it('strips characters illegal on Windows', () => {
    expect(windows.sanitizeFileName('a<b>:c"d/e\\f|g?h*i')).toBe('a b c d e f g h i');
  });

  it('suffixes reserved device names so the file can be created', () => {
    for (const reserved of ['CON', 'NUL', 'COM1', 'LPT9', 'aux', 'prn']) {
      expect(windows.sanitizeFileName(reserved)).toBe(`${reserved}_`);
    }
  });

  it('does not suffix names that merely start like a device name', () => {
    expect(windows.sanitizeFileName('CONSOLE')).toBe('CONSOLE');
    expect(windows.sanitizeFileName('com10')).toBe('com10');
    expect(windows.sanitizeFileName('NULLED')).toBe('NULLED');
  });

  it('strips trailing dots and spaces that Win32 removes silently', () => {
    // Otherwise "Report." and "Report" are one folder on Windows and two on Linux.
    expect(windows.sanitizeFileName('Report...')).toBe('Report');
    expect(windows.sanitizeFileName('Report   ')).toBe('Report');
  });

  it('rejects invalid names in validation as well as generation', () => {
    expect(windows.isValidFileName('good-name.jpg')).toBe(true);
    expect(windows.isValidFileName('bad<name>.jpg')).toBe(false);
    expect(windows.isValidFileName('CON')).toBe(false);
    expect(windows.isValidFileName('trailing.')).toBe(false);
    expect(windows.isValidFileName('')).toBe(false);
  });
});

// ── macOS ────────────────────────────────────────────────────────────────

describe('MacAdapter filename rules', () => {
  it('strips the path separator and the legacy colon separator', () => {
    expect(macos.sanitizeFileName('a/b')).toBe('a b');
    expect(macos.sanitizeFileName('a:b')).toBe('a b');
  });

  it('preserves characters Windows would strip', () => {
    // `?`, `*`, `"` and `<>` are all perfectly legal on macOS.
    expect(macos.sanitizeFileName('What? *Star* "Quote"')).toBe('What? *Star* "Quote"');
  });

  it('has no reserved device names', () => {
    expect(macos.sanitizeFileName('CON')).toBe('CON');
    expect(macos.sanitizeFileName('NUL')).toBe('NUL');
  });

  it('normalises to NFC so HFS+ cannot create colliding names', () => {
    // HFS+ stores NFD regardless of input, so "e"+combining-acute and "é"
    // would otherwise become the same directory.
    expect(macos.sanitizeFileName('cafe\u0301')).toBe(macos.sanitizeFileName('caf\u00e9'));
    expect(macos.sanitizeFileName('caf\u00e9')).toBe('caf\u00e9');
  });
});

// ── Linux ────────────────────────────────────────────────────────────────

describe('LinuxAdapter filename rules', () => {
  it('strips only the path separator and control characters', () => {
    expect(linux.sanitizeFileName('a/b')).toBe('a b');
    expect(linux.sanitizeFileName(`a\x00b`)).toBe('a b');
  });

  it('preserves everything else', () => {
    // Linux allows all of these as ordinary filename characters.
    expect(linux.sanitizeFileName('What: *Star* "Quote" <Tag> |Pipe| ?')).toBe(
      'What: *Star* "Quote" <Tag> |Pipe| ?'
    );
    expect(linux.sanitizeFileName('CON')).toBe('CON');
    expect(linux.sanitizeFileName('Report.')).toBe('Report.');
  });
});

// ── The point of the layer: real per-OS differences ───────────────────────

describe('per-OS behaviour', () => {
  it('produces genuinely different names per OS for the same input', () => {
    const input = 'Chapter 1: What? *Bonus*';
    const onWindows = windows.sanitizeFileName(input);
    const onMac = macos.sanitizeFileName(input);
    const onLinux = linux.sanitizeFileName(input);

    // Windows strips `:`, `?` and `*`; macOS strips `:` but keeps `?`/`*`;
    // Linux keeps all three.
    expect(onWindows).toBe('Chapter 1 What Bonus');
    expect(onMac).toBe('Chapter 1 What? *Bonus*');
    expect(onLinux).toBe('Chapter 1: What? *Bonus*');
    expect(new Set([onWindows, onMac, onLinux]).size).toBe(3);
  });

  it('agrees across platforms on characters that are illegal everywhere', () => {
    // `/` and control chars must be stripped on all three.
    for (const adapter of [windows, macos, linux]) {
      expect(adapter.sanitizeFileName('a/b\x01c')).toBe('a b c');
    }
  });

  it('keeps every output within the filesystem byte limit', () => {
    for (const adapter of [windows, macos, linux]) {
      const result = adapter.sanitizeFileName('中'.repeat(500));
      expect(Buffer.byteLength(result, 'utf8')).toBeLessThanOrEqual(MAX_FILENAME_BYTES);
    }
  });
});

// ── Directory layout ─────────────────────────────────────────────────────

describe('platform directories', () => {
  it('derives config/data/cache under a test root override', () => {
    for (const adapter of [windows, macos, linux]) {
      const d = adapter.directories('/tmp/x');
      expect(d.configDir).toBe(path.join('/tmp/x', 'config'));
      expect(d.dataDir).toBe(path.join('/tmp/x', 'data'));
      expect(d.cacheDir).toBe(path.join('/tmp/x', 'cache'));
      expect(d.logsDir).toBe(path.join('/tmp/x', 'logs'));
    }
  });

  it('places the three data files in the config directory', () => {
    for (const adapter of [windows, macos, linux]) {
      const d = adapter.directories('/tmp/x');
      expect(d.settingsFile).toBe(path.join(d.configDir, 'settings.json'));
      expect(d.libraryFile).toBe(path.join(d.configDir, 'library.json'));
      expect(d.vaultFile).toBe(path.join(d.configDir, 'auth.vault.json'));
    }
  });

  it('keeps downloads under the data directory on every platform', () => {
    for (const adapter of [windows, macos, linux]) {
      const d = adapter.directories('/tmp/x');
      expect(d.downloadsDir).toBe(path.join(d.dataDir, 'Downloads'));
    }
  });

  it('uses each OS convention when no override is given', () => {
    const winDirs = windows.directories();
    expect(winDirs.configDir).toContain('AppData');
    expect(winDirs.cacheDir).toContain('Cache');
    // Windows logs sit in the app data dir (Local), not Roaming.
    expect(winDirs.logsDir).toBe(path.join(winDirs.dataDir, 'Logs'));

    const macDirs = macos.directories();
    expect(macDirs.configDir).toContain(path.join('Library', 'Application Support'));
    expect(macDirs.cacheDir).toContain(path.join('Library', 'Caches'));
    expect(macDirs.logsDir).toContain(path.join('Library', 'Logs'));

    const linuxDirs = linux.directories();
    expect(linuxDirs.configDir).toContain('.config');
    expect(linuxDirs.logsDir).toContain(path.join('.local', 'state'));
  });
});

// ── UTF-8 truncation ─────────────────────────────────────────────────────

describe('truncateUtf8', () => {
  it('leaves short input untouched', () => {
    expect(truncateUtf8('hello', 100)).toBe('hello');
  });

  it('truncates at a code point boundary', () => {
    expect(truncateUtf8('中'.repeat(10), 10)).toBe('中'.repeat(3));
  });

  it('respects the byte budget for mixed content', () => {
    expect(truncateUtf8('ab中cd', 4)).toBe('ab');
  });

  it('handles an empty budget', () => {
    expect(truncateUtf8('abc', 0)).toBe('');
  });

  it('never exceeds the budget in bytes', () => {
    for (const budget of [1, 2, 3, 7, 16, 64]) {
      expect(Buffer.byteLength(truncateUtf8('中'.repeat(50), budget), 'utf8')).toBeLessThanOrEqual(
        budget
      );
    }
  });
});

// ── Portable names ───────────────────────────────────────────────────────

describe('portableFileName', () => {
  it('produces a name legal on all three platforms', () => {
    const portable = portableFileName('Chapter 1: What? *Bonus*');

    // Must be accepted by every adapter's validator.
    expect(windows.isValidFileName(portable)).toBe(true);
    expect(macos.isValidFileName(portable)).toBe(true);
    expect(linux.isValidFileName(portable)).toBe(true);
  });

  it('is stricter than the Linux rule, which is the point', () => {
    expect(linux.sanitizeFileName('a:b?c')).toBe('a:b?c');
    expect(portableFileName('a:b?c')).toBe('a b c');
  });

  it('caps by bytes so the name survives every filesystem', () => {
    expect(Buffer.byteLength(portableFileName('中'.repeat(500)), 'utf8')).toBeLessThanOrEqual(
      MAX_FILENAME_BYTES
    );
  });
});

// ── Program search directories ────────────────────────────────────────────

describe('searchProgramDirs', () => {
  it('returns absolute directory lists on every platform', () => {
    for (const adapter of [windows, macos, linux]) {
      const dirs = adapter.searchProgramDirs();
      expect(dirs.length).toBeGreaterThan(0);
      for (const dir of dirs) {
        // POSIX-absolute, or Windows drive-absolute (`C:\…` — note that
        // `C:Program Files` without a separator would be drive-relative).
        expect(path.isAbsolute(dir) || /^[a-zA-Z]:[\\/]/.test(dir)).toBe(true);
      }
    }
  });

  it('follows each OS convention', () => {
    expect(
      windows.searchProgramDirs().some((d) => /Program Files|Programs/i.test(d))
    ).toBe(true);
    expect(
      macos.searchProgramDirs().some((d) => d.includes('Applications') || d.includes('bin'))
    ).toBe(true);
    expect(
      linux
        .searchProgramDirs()
        .some((d) => d.includes('/usr') || d.includes('/opt') || d.includes('.local'))
    ).toBe(true);
  });
});

describe('windowChrome', () => {
  it('keeps native traffic lights on macOS (hiddenInset, no recreation)', () => {
    expect(macos.windowChrome()).toEqual({
      frame: false,
      titleBarStyle: 'hiddenInset',
      controls: 'native',
    });
  });

  it('is frameless with renderer-drawn controls on Windows', () => {
    expect(windows.windowChrome()).toEqual({
      frame: false,
      titleBarStyle: 'hidden',
      controls: 'custom',
    });
  });

  it('is frameless-custom on generic Linux, native decorations on KDE', () => {
    expect(linux.windowChrome({})).toEqual({
      frame: false,
      titleBarStyle: 'hidden',
      controls: 'custom',
    });
    expect(linux.windowChrome({ XDG_CURRENT_DESKTOP: 'GNOME' }).controls).toBe('custom');
    expect(linux.windowChrome({ XDG_CURRENT_DESKTOP: 'KDE' })).toEqual({
      frame: true,
      controls: 'native',
    });
    expect(linux.windowChrome({ XDG_SESSION_DESKTOP: 'plasma' }).controls).toBe('native');
    expect(linux.windowChrome({ DESKTOP_SESSION: 'plasma5' }).controls).toBe('native');
  });
});

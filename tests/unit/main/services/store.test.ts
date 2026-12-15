import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import {
  HISTORY_LIMIT,
  LocalStore,
  PIN_ITERATIONS,
} from '../../../../src/main/services/store';
import { getAppDirectories } from '../../../../src/main/services/appDirectories';
import type { DownloadedGallery } from '../../../../src/shared/types';
import { makeTempDirTracker } from '../../../helpers/tempDir';

const dirs = makeTempDirTracker('nh-store-');

let root: string;
let store: LocalStore;

beforeEach(async () => {
  root = dirs.create().path;
  store = new LocalStore({ rootDir: root });
  await store.init();
});

afterEach(() => {
  dirs.cleanupAll();
});

function readSettingsFile(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(getAppDirectories(root).settingsFile, 'utf8'));
}

function readLibraryFile(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(getAppDirectories(root).libraryFile, 'utf8'));
}

// ── appDirectories ───────────────────────────────────────────────────────

describe('getAppDirectories', () => {
  it('derives a root override into config/data/cache subdirectories', () => {
    const d = getAppDirectories('/tmp/x');
    expect(d.configDir).toContain(path.join('x', 'config'));
    expect(d.dataDir).toContain(path.join('x', 'data'));
    expect(d.cacheDir).toContain(path.join('x', 'cache'));
  });

  it('places the three data files in the config directory', () => {
    const d = getAppDirectories('/tmp/x');
    expect(d.settingsFile).toBe(path.join(d.configDir, 'settings.json'));
    expect(d.libraryFile).toBe(path.join(d.configDir, 'library.json'));
    expect(d.vaultFile).toBe(path.join(d.configDir, 'auth.vault.json'));
  });

  it('puts downloads under the data directory', () => {
    const d = getAppDirectories('/tmp/x');
    expect(d.downloadsDir).toBe(path.join(d.dataDir, 'Downloads'));
  });
});

// ── Startup behaviour ────────────────────────────────────────────────────

describe('LocalStore startup', () => {
  it('has usable defaults before init() touches disk', () => {
    // Constructing must not require the files to exist — the app paints first.
    const fresh = new LocalStore({ rootDir: dirs.create().path });
    const settings = fresh.getSettings();
    expect(settings.locale).toBe('en');
    expect(settings.downloadFormat).toBe('cbz');
    expect(fresh.getLibrary().history).toEqual([]);
  });

  it('creates the directory layout on init', () => {
    const d = getAppDirectories(root);
    expect(fs.existsSync(d.configDir)).toBe(true);
    expect(fs.existsSync(d.downloadsDir)).toBe(true);
  });

  it('starts from defaults when the files are missing', () => {
    expect(store.getSettings().locale).toBe('en');
    expect(store.getLibrary().collections).toEqual([]);
  });

  it('survives a corrupt settings file', async () => {
    const d = getAppDirectories(root);
    fs.writeFileSync(d.settingsFile, '{ not json', 'utf8');

    const fresh = new LocalStore({ rootDir: root });
    await fresh.init();

    expect(fresh.getSettings().locale).toBe('en');
  });

  it('survives a corrupt library file', async () => {
    const d = getAppDirectories(root);
    fs.writeFileSync(d.libraryFile, 'nonsense', 'utf8');

    const fresh = new LocalStore({ rootDir: root });
    await fresh.init();

    expect(fresh.getLibrary()).toEqual({ localFavorites: [], history: [], collections: [], downloads: [] });
  });

  it('falls back field by field rather than wholesale', async () => {
    const d = getAppDirectories(root);
    fs.writeFileSync(
      d.settingsFile,
      JSON.stringify({ locale: 'klingon', downloadFormat: 'cbz', reader: { mode: 'double', fit: 'nonsense' } }),
      'utf8'
    );

    const fresh = new LocalStore({ rootDir: root });
    await fresh.init();
    const s = fresh.getSettings();

    expect(s.locale).toBe('en'); // invalid enum → default
    expect(s.reader.mode).toBe('double'); // valid value preserved
    expect(s.reader.fit).toBe('height'); // invalid enum → default
    expect(s.bossKey).toBe('CommandOrControl+Shift+H'); // untouched default
  });
});

// ── Settings ─────────────────────────────────────────────────────────────

describe('LocalStore settings', () => {
  it('merges nested settings rather than replacing them', () => {
    store.updateSettings({ reader: { mode: 'double' } as never });

    const s = store.getSettings();
    expect(s.reader.mode).toBe('double');
    // Sibling fields must survive the merge.
    expect(s.reader.direction).toBe('rtl');
    expect(s.reader.preloadPages).toBe(4);
  });

  it('persists settings to disk', async () => {
    store.updateSettings({ locale: 'ja' });
    await store.flushAll();

    expect(readSettingsFile().locale).toBe('ja');
  });

  it('round-trips settings through a reload', async () => {
    store.updateSettings({ locale: 'ja', sfwBlur: false });
    await store.flushAll();

    const fresh = new LocalStore({ rootDir: root });
    await fresh.init();

    expect(fresh.getSettings().locale).toBe('ja');
    expect(fresh.getSettings().sfwBlur).toBe(false);
  });

  it('defaults adshieldEnabled on and persists toggles', async () => {
    expect(store.getSettings().adshieldEnabled).toBe(true);
    store.updateSettings({ adshieldEnabled: false });
    await store.flushAll();

    const fresh = new LocalStore({ rootDir: root });
    await fresh.init();
    expect(fresh.getSettings().adshieldEnabled).toBe(false);
  });

  it('defaults colorScheme to dark and persists changes', async () => {
    expect(store.getSettings().colorScheme).toBe('dark');
    store.updateSettings({ colorScheme: 'light' });
    await store.flushAll();

    const fresh = new LocalStore({ rootDir: root });
    await fresh.init();
    expect(fresh.getSettings().colorScheme).toBe('light');
  });

  it('defaults devLogLevel to info and prodLogLevel to null, and persists changes', async () => {
    expect(store.getSettings().devLogLevel).toBe('info');
    expect(store.getSettings().prodLogLevel).toBeNull();
    store.updateSettings({ devLogLevel: 'debug' });
    await store.flushAll();

    const fresh = new LocalStore({ rootDir: root });
    await fresh.init();
    expect(fresh.getSettings().devLogLevel).toBe('debug');
  });

  it('keeps dev and prod log levels in separate keys', async () => {
    store.updateSettings({ prodLogLevel: 'warn' });
    await store.flushAll();

    const fresh = new LocalStore({ rootDir: root });
    await fresh.init();
    expect(fresh.getSettings().prodLogLevel).toBe('warn');
    // Writing the production key must not touch the dev key.
    expect(fresh.getSettings().devLogLevel).toBe('info');
  });

  it('loads an explicit null devLogLevel as disabled, not the dev default', async () => {
    store.updateSettings({ devLogLevel: null });
    await store.flushAll();

    const fresh = new LocalStore({ rootDir: root });
    await fresh.init();
    expect(fresh.getSettings().devLogLevel).toBeNull();
  });

  it('never exposes PIN material through getSettings()', async () => {
    await store.setPin('1234');
    const settings = store.getSettings() as Record<string, unknown>;

    expect(settings).not.toHaveProperty('pinSalt');
    expect(settings).not.toHaveProperty('pinDerived');
  });

  it('notifies settings listeners on change', () => {
    const seen: string[] = [];
    store.onSettingsChanged((s) => seen.push(s.locale));

    store.updateSettings({ locale: 'ja' });
    expect(seen).toContain('ja');
  });
});

// ── Filter profiles ──────────────────────────────────────────────────────

describe('LocalStore filter profiles', () => {
  it('creates a profile from the current filters', () => {
    store.updateSettings({ filters: { minPages: 10 } as never });
    const after = store.saveFilterProfile('Long reads');

    expect(after.filterProfiles).toHaveLength(1);
    expect(after.filterProfiles[0].name).toBe('Long reads');
    expect(after.activeFilterProfileId).toBe(after.filterProfiles[0].id);
  });

  it('snapshots filters so later edits do not mutate the profile', () => {
    store.updateSettings({ filters: { minPages: 10 } as never });
    store.saveFilterProfile('Snapshot');

    store.updateSettings({ filters: { minPages: 99 } as never });

    expect(store.getSettings().filterProfiles[0].filters.minPages).toBe(10);
  });

  it('ignores a blank profile name', () => {
    const before = store.getSettings();
    const after = store.saveFilterProfile('   ');
    expect(after.filterProfiles).toHaveLength(0);
    expect(before.filterProfiles).toEqual(after.filterProfiles);
  });

  it('overwrites an existing profile when given its id', () => {
    const created = store.saveFilterProfile('First');
    const id = created.filterProfiles[0].id;

    store.updateSettings({ filters: { minPages: 5 } as never });
    const after = store.saveFilterProfile('Renamed', id);

    expect(after.filterProfiles).toHaveLength(1);
    expect(after.filterProfiles[0].name).toBe('Renamed');
  });

  it('applies a profile to the live filters', () => {
    store.updateSettings({ filters: { minPages: 10 } as never });
    const id = store.saveFilterProfile('Profile').filterProfiles[0].id;

    store.updateSettings({ filters: { minPages: 0 } as never });
    const after = store.applyFilterProfile(id);

    expect(after.filters.minPages).toBe(10);
    expect(after.activeFilterProfileId).toBe(id);
  });

  it('renames and deletes profiles', () => {
    const id = store.saveFilterProfile('Old').filterProfiles[0].id;

    expect(store.renameFilterProfile(id, 'New').filterProfiles[0].name).toBe('New');

    const afterDelete = store.deleteFilterProfile(id);
    expect(afterDelete.filterProfiles).toHaveLength(0);
    expect(afterDelete.activeFilterProfileId).toBeNull();
  });

  it('clears the active id when the active profile is deleted', () => {
    const id = store.saveFilterProfile('Only').filterProfiles[0].id;
    expect(store.deleteFilterProfile(id).activeFilterProfileId).toBeNull();
  });

  it('ignores operations on an unknown profile id', () => {
    store.saveFilterProfile('Real');
    expect(store.applyFilterProfile('nope').filterProfiles).toHaveLength(1);
    expect(store.deleteFilterProfile('nope').filterProfiles).toHaveLength(1);
  });
});

// ── PIN ──────────────────────────────────────────────────────────────────

describe('LocalStore PIN', () => {
  it('rejects a PIN shorter than the minimum', async () => {
    expect(await store.setPin('12')).toBe(false);
    expect(store.getSettings().pinEnabled).toBe(false);
  });

  it('stores derived material, never the PIN itself', async () => {
    await store.setPin('1234');
    await store.flushAll();

    const raw = fs.readFileSync(getAppDirectories(root).settingsFile, 'utf8');
    expect(raw).not.toContain('1234');
    expect(raw).toContain('pinDerived');
  });

  it('verifies the correct PIN and rejects an incorrect one', async () => {
    await store.setPin('1234');
    expect(await store.verifyPin('1234')).toBe(true);
    expect(await store.verifyPin('9999')).toBe(false);
  });

  it('permits everything when no PIN is configured', async () => {
    expect(await store.verifyPin('anything')).toBe(true);
  });

  it('clears the PIN and its derived material', async () => {
    await store.setPin('1234');
    store.clearPin();

    expect(store.getSettings().pinEnabled).toBe(false);
    expect(await store.verifyPin('1234')).toBe(true);
    await store.flushAll();
    expect(readSettingsFile()).not.toHaveProperty('pinSalt');
  });

  it('uses a strong PBKDF2 configuration', () => {
    // Guard against the iteration count being quietly weakened later.
    expect(PIN_ITERATIONS).toBeGreaterThanOrEqual(100_000);
  });
});

// ── Library: favourites and history ──────────────────────────────────────

describe('LocalStore favourites and history', () => {
  const fav = { galleryId: 1, title: 'T', thumbnailUrl: 'u', numPages: 10 };

  it('toggles a favourite on and off', () => {
    expect(store.toggleLocalFavorite(fav).localFavorites).toHaveLength(1);
    expect(store.toggleLocalFavorite(fav).localFavorites).toHaveLength(0);
  });

  it('records history newest-first and de-duplicates', () => {
    store.recordHistory({ ...fav, galleryId: 1, lastPage: 1 });
    store.recordHistory({ ...fav, galleryId: 2, lastPage: 1 });
    store.recordHistory({ ...fav, galleryId: 1, lastPage: 5 });

    const history = store.getLibrary().history;
    expect(history).toHaveLength(2);
    expect(history[0].galleryId).toBe(1);
    expect(history[0].lastPage).toBe(5);
  });

  it('caps history so the file cannot grow without bound', () => {
    for (let i = 0; i < HISTORY_LIMIT + 25; i++) {
      store.recordHistory({ ...fav, galleryId: i, lastPage: 1 });
    }
    expect(store.getLibrary().history).toHaveLength(HISTORY_LIMIT);
  });

  it('clears history', () => {
    store.recordHistory({ ...fav, lastPage: 1 });
    expect(store.clearHistory().history).toEqual([]);
  });

  it('persists library changes', async () => {
    store.toggleLocalFavorite(fav);
    await store.flushAll();

    expect(readLibraryFile().localFavorites).toHaveLength(1);
  });
});

// ── Library: collections ─────────────────────────────────────────────────

describe('LocalStore collections', () => {
  function makeCollection(name = 'Reading list') {
    return store.createCollection(name).collections[0];
  }

  it('creates, renames and deletes collections', () => {
    const col = makeCollection();
    expect(store.getLibrary().collections).toHaveLength(1);

    expect(store.renameCollection(col.id, 'Renamed').collections[0].name).toBe('Renamed');
    expect(store.deleteCollection(col.id).collections).toHaveLength(0);
  });

  it('ignores a blank collection name', () => {
    expect(store.createCollection('   ').collections).toHaveLength(0);
  });

  it('toggles an item in and out of a collection', () => {
    const col = makeCollection();
    const item = { galleryId: 7, title: 'G', numPages: 3 };

    store.toggleCollectionItem(col.id, item);
    expect(store.getLibrary().collections[0].galleryIds).toEqual([7]);

    store.toggleCollectionItem(col.id, item);
    expect(store.getLibrary().collections[0].galleryIds).toEqual([]);
  });

  it('reorders without dropping members the caller omitted', () => {
    const col = makeCollection();
    for (const id of [1, 2, 3]) store.toggleCollectionItem(col.id, { galleryId: id });

    // Caller supplies only two of the three — the third must survive at the end.
    store.reorderCollection(col.id, [3, 1]);

    expect(store.getLibrary().collections[0].galleryIds).toEqual([3, 1, 2]);
  });

  it('ignores reorder ids that are not members', () => {
    const col = makeCollection();
    store.toggleCollectionItem(col.id, { galleryId: 1 });

    store.reorderCollection(col.id, [99, 1]);

    expect(store.getLibrary().collections[0].galleryIds).toEqual([1]);
  });
});

// ── Library: import ──────────────────────────────────────────────────────

describe('LocalStore collection import', () => {
  it('creates new collections and reports the count', () => {
    const count = store.mergeImportedCollections([
      { name: 'A', galleryIds: [1, 2] },
      { name: 'B', galleryIds: [3] },
    ]);

    expect(count).toBe(2);
    expect(store.getLibrary().collections).toHaveLength(2);
  });

  it('merges into an existing collection by case-insensitive name', () => {
    store.createCollection('Reading list');
    store.mergeImportedCollections([{ name: 'reading LIST', galleryIds: [9] }]);

    const collections = store.getLibrary().collections;
    expect(collections).toHaveLength(1);
    expect(collections[0].galleryIds).toContain(9);
  });

  it('reports zero new collections when everything merged', () => {
    store.createCollection('Dup');
    expect(store.mergeImportedCollections([{ name: 'dup', galleryIds: [1] }])).toBe(0);
  });

  it('de-duplicates gallery ids on merge', () => {
    store.createCollection('C');
    store.mergeImportedCollections([{ name: 'C', galleryIds: [1, 1, 2] }]);

    expect(store.getLibrary().collections[0].galleryIds).toEqual([1, 2]);
  });

  it('ignores malformed records rather than failing the import', () => {
    const count = store.mergeImportedCollections([
      null,
      'not-an-object',
      { name: '   ' },
      { name: 'Valid', galleryIds: ['x', 1] },
    ]);

    expect(count).toBe(1);
    expect(store.getLibrary().collections[0].galleryIds).toEqual([1]);
  });

  it('ignores non-array input', () => {
    expect(store.mergeImportedCollections({ nope: true })).toBe(0);
  });
});

// ── Library: downloads ───────────────────────────────────────────────────

describe('LocalStore downloads', () => {
  const record = (galleryId: number): DownloadedGallery => ({
    galleryId,
    title: `G${galleryId}`,
    numPages: 5,
    format: 'cbz',
    outputPath: `/o/${galleryId}.cbz`,
    coverPath: `/o/${galleryId}.jpg`,
    downloadedAt: Date.now(),
    sizeBytes: 100,
  });

  it('inserts and replaces download records by gallery id', () => {
    store.upsertDownload(record(1));
    store.upsertDownload(record(2));
    store.upsertDownload(record(1));

    const downloads = store.getLibrary().downloads;
    expect(downloads).toHaveLength(2);
    expect(downloads[0].galleryId).toBe(1); // replacement goes to the front
  });

  it('removes a download record', () => {
    store.upsertDownload(record(1));
    store.removeDownload(1);
    expect(store.getLibrary().downloads).toEqual([]);
  });
});

// ── Persistence mechanics ────────────────────────────────────────────────

describe('LocalStore persistence', () => {
  it('serializes writes so the last update wins', async () => {
    for (let i = 0; i < 20; i++) {
      store.updateSettings({ locale: 'en', bossKey: `key-${i}` });
    }
    await store.flushAll();

    expect(readSettingsFile().bossKey).toBe('key-19');
  });

  it('does not leave temp files behind', async () => {
    store.updateSettings({ locale: 'ja' });
    await store.flushAll();

    const configDir = getAppDirectories(root).configDir;
    const leftovers = fs.readdirSync(configDir).filter((f) => f.endsWith('.tmp'));
    expect(leftovers).toEqual([]);
  });

  it('flushAll resolves when nothing is pending', async () => {
    await expect(store.flushAll()).resolves.toBeUndefined();
  });
});

/**
 * Filesystem helpers for suites that need a real disk (cache persistence,
 * settings round-trips, CBZ archives).
 *
 * Each helper returns a path under the OS temp directory plus a cleanup
 * function. Suites must call cleanup in `afterEach`/`afterAll` — Vitest will
 * not do it for us, and leftover directories accumulate quickly when tests
 * run in parallel.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export interface TempDir {
  path: string;
  cleanup: () => void;
}

/** Create an isolated temporary directory. */
export function makeTempDir(prefix = 'nh-reader-test-'): TempDir {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  return {
    path: dir,
    cleanup: () => {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup; a locked file must not fail the suite.
      }
    },
  };
}

/**
 * Collect several temp dirs and clean them all at once.
 * Use with `beforeEach`/`afterEach` for a suite that needs a fresh dir per test.
 */
export function makeTempDirTracker(prefix?: string) {
  const dirs: TempDir[] = [];
  return {
    create(): TempDir {
      const dir = makeTempDir(prefix);
      dirs.push(dir);
      return dir;
    },
    cleanupAll(): void {
      while (dirs.length > 0) {
        dirs.pop()?.cleanup();
      }
    },
  };
}

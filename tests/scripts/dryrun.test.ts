import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Dry-run contracts for the script entry points.
 *
 * Every script under `scripts/` (and the test entry at `tests/run.mjs`)
 * must honour `--dry-run`: exit 0, print what it *would* do, and mutate
 * nothing. These tests pin that behaviour — a script that silently
 * executes for real under `--dry-run` (or crashes on the flag) fails here.
 * Run via the `scripts` lane: `node tests/run.mjs --lane=scripts`.
 */

const ROOT = process.cwd();

interface ScriptRun {
  status: number | null;
  out: string;
}

function runScript(relPath: string, args: string[] = []): ScriptRun {
  const res = spawnSync(process.execPath, [path.join(ROOT, relPath), ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 180_000,
  });
  return { status: res.status, out: `${res.stdout ?? ''}${res.stderr ?? ''}` };
}

describe('script dry-run contracts', () => {
  it('build pipeline expands its plan without executing', () => {
    const { status, out } = runScript('scripts/build/all.mjs', ['--dry-run', '--no-package']);
    expect(status).toBe(0);
    expect(out).toMatch(/DRY RUN/i);
    expect(out).toContain('would run');
  }, 180_000);

  it('typecheck dry-run would invoke tsc for both projects', () => {
    const { status, out } = runScript('scripts/check/typecheck.mjs', ['--dry-run']);
    expect(status).toBe(0);
    expect(out).toContain('would run');
    expect(out).toContain('tsc');
  }, 180_000);

  it('lint dry-run would invoke eslint', () => {
    const { status, out } = runScript('scripts/check/lint.mjs', ['--dry-run']);
    expect(status).toBe(0);
    expect(out).toContain('would run');
    expect(out).toContain('eslint');
  }, 180_000);

  it('unit lane dry-run would invoke vitest', () => {
    const { status, out } = runScript('scripts/test/unit.mjs', ['--dry-run']);
    expect(status).toBe(0);
    expect(out).toContain('would run');
    expect(out).toContain('vitest');
  }, 180_000);

  it('cdp lane dry-run stops at the plan (no app launched)', () => {
    const { status, out } = runScript('scripts/test/cdp.mjs', ['--dry-run']);
    expect(status).toBe(0);
    expect(out).toMatch(/dry-run|CDP/i);
  }, 180_000);

  it('clean dry-run removes nothing', () => {
    const distDir = path.join(ROOT, 'dist');
    const existedBefore = fs.existsSync(distDir);
    const { status, out } = runScript('scripts/clean/dist.mjs', ['--dry-run']);
    expect(status).toBe(0);
    // The one assertion that matters: dry-run must not delete.
    expect(fs.existsSync(distDir)).toBe(existedBefore);
    if (existedBefore) expect(out).toContain('would remove');
  }, 180_000);

  it('tests/run.mjs dispatches lanes and rejects unknown ones', () => {
    const ok = runScript('tests/run.mjs', ['--lane=unit', '--dry-run']);
    expect(ok.status).toBe(0);
    expect(ok.out).toContain('unit lane');

    const bad = runScript('tests/run.mjs', ['--lane=bogus', '--dry-run']);
    expect(bad.status).not.toBe(0);
    expect(bad.out).toContain('unknown lane');
  }, 180_000);
});

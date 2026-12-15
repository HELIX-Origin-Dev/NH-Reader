#!/usr/bin/env node
/**
 * Test-suite entry point (root of `tests/`).
 *
 * Suites are modular by function/lane under this folder:
 *   tests/unit/**     fast lane, no app needed (scripts/test/unit.mjs)
 *   tests/cdp/**      real-Electron smoke lane over DevTools
 *                     (scripts/test/cdp.mjs; own vitest config + launcher)
 *   tests/scripts/**  dry-run contract tests for script entry points
 *                     (scripts/test/scripts.mjs)
 *   tests/helpers/    shared fixtures/mocks/clients for all lanes
 *
 * Check gates are lanes too, so this entry is the single QA door:
 *   lint       scripts/check/lint.mjs
 *   typecheck  scripts/check/typecheck.mjs
 *
 * Usage:
 *   node tests/run.mjs [--lane=unit|cdp|smoke|lint|typecheck|scripts|all]
 *                      [patterns...] [--dry-run]
 *   node tests/run.mjs unit [patterns...]      (positional lane alias)
 *
 * Default lane is `unit`. `--all` runs unit → lint → typecheck →
 * scripts → cdp, stopping at the first failure. Lane-specific options
 * (e.g. `--port` for cdp) pass through untouched.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(HERE, '..');

const LANES = {
  unit: path.join(ROOT_DIR, 'scripts', 'test', 'unit.mjs'),
  cdp: path.join(ROOT_DIR, 'scripts', 'test', 'cdp.mjs'),
  lint: path.join(ROOT_DIR, 'scripts', 'check', 'lint.mjs'),
  typecheck: path.join(ROOT_DIR, 'scripts', 'check', 'typecheck.mjs'),
  scripts: path.join(ROOT_DIR, 'scripts', 'test', 'scripts.mjs'),
};

/** `smoke` is the readable name for the CDP lane. */
const ALIASES = { smoke: 'cdp' };

const ALL_ORDER = ['unit', 'lint', 'typecheck', 'scripts', 'cdp'];

const LANE_NAMES = [...Object.keys(LANES), ...Object.keys(ALIASES), 'all'];

function parseArgs(argv) {
  let lane = 'unit';
  const rest = [];
  for (const arg of argv) {
    if (arg.startsWith('--lane=')) {
      lane = arg.slice('--lane='.length);
    } else if (LANE_NAMES.includes(arg) && rest.length === 0 && !arg.startsWith('-')) {
      lane = arg;
    } else {
      rest.push(arg);
    }
  }
  return { lane: ALIASES[lane] ?? lane, rest };
}

function runLane(lane, args) {
  const script = LANES[lane];
  if (!script) {
    console.error(`[tests] unknown lane "${lane}" (expected: ${LANE_NAMES.join(' | ')})`);
    process.exit(2);
  }
  console.log(`\n━━ tests: ${lane} lane ━━`);
  try {
    execFileSync(process.execPath, [script, ...args], { stdio: 'inherit', cwd: ROOT_DIR });
    return 0;
  } catch (err) {
    return typeof err.status === 'number' ? err.status : 1;
  }
}

function main() {
  const { lane, rest } = parseArgs(process.argv.slice(2));
  if (lane === 'all') {
    for (const step of ALL_ORDER) {
      const code = runLane(step, rest);
      if (code !== 0) process.exit(code);
    }
    process.exit(0);
  }
  process.exit(runLane(lane, rest));
}

main();

#!/usr/bin/env node
/**
 * Package the built app with electron-builder.
 *
 * This does NOT build the app first — it consumes `dist/` and `dist-electron/`.
 * Use `scripts/build/all.mjs` when you want build + package in one step.
 *
 * Usage:
 *   node scripts/build/package.mjs --target=win|mac|linux|all|dir [--dry-run] [--sign]
 *
 * Flags:
 *   --target=<t>  win | mac | linux | all | dir   (default: current platform)
 *   --dir         unpacked output only, no installer — fastest local check
 *   --sign        enable code signing (off by default for local builds)
 *   --dry-run     print the plan, change nothing
 */
import { run, log, timed, fail, announceMode, parseFlag, exists, IS_WIN } from '../_common.mjs';

const SCOPE = 'build:package';

const TARGETS = {
  win: ['--win'],
  mac: ['--mac'],
  linux: ['--linux'],
  all: [],
  dir: ['--dir'],
};

const TARGET_LABELS = {
  win: 'Windows (NSIS)',
  mac: 'macOS (DMG + ZIP)',
  linux: 'Linux (AppImage + DEB)',
  all: 'all platforms',
  dir: 'unpacked directory',
};

/** Fail early and clearly when prerequisites are missing. */
function assertBuildOutputs() {
  const required = [
    ['dist', 'renderer bundle — run scripts/build/renderer.mjs first'],
    ['dist-electron', 'main/preload/shared — run scripts/build/electron.mjs first'],
    ['package.json', 'project manifest'],
  ];
  const missing = required.filter(([p]) => !exists(p));
  if (missing.length) {
    throw new Error(
      `Cannot package — missing build input(s):\n` +
        missing.map(([p, why]) => `  - ${p}  (${why})`).join('\n')
    );
  }
}

async function main() {
  announceMode(SCOPE);
  log.section(SCOPE, 'Package (electron-builder)');

  const platformDefault = IS_WIN ? 'win' : process.platform === 'darwin' ? 'mac' : 'linux';
  const target = String(parseFlag('target', platformDefault)).toLowerCase();
  const flags = TARGETS[target];
  if (!flags) {
    throw new Error(`Unknown --target=${target}. Expected one of: ${Object.keys(TARGETS).join(', ')}`);
  }

  log.step(SCOPE, `target: ${target} — ${TARGET_LABELS[target]}`);
  assertBuildOutputs();

  const args = [...flags];
  if (!parseFlag('sign')) {
    // Local builds stay unsigned; CI passes --sign with its certs configured.
    args.push('-c.win.signAndEditExecutable=false');
    log.step(SCOPE, 'signing: disabled (pass --sign to enable)');
  }
  args.push('-c.directories.output=build/release');
  log.step(SCOPE, 'output: build/release/');

  await timed(SCOPE, `electron-builder (${target})`, () => run('electron-builder', args));
  log.ok(SCOPE, 'artifacts written to build/release/');
}

main().catch(fail(SCOPE));

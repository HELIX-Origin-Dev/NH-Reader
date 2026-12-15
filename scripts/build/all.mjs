#!/usr/bin/env node
/**
 * Full build pipeline: renderer → main/preload/shared → (optionally) package.
 *
 * This is the composition point. Each phase is a standalone script, so you can
 * always run one of them directly when you only need that phase.
 *
 * Usage:
 *   node scripts/build/all.mjs [--target=win|mac|linux|all|dir] [--dry-run] [--no-package] [--sign]
 *
 * Flags:
 *   --target=<t>  forwarded to scripts/build/package.mjs
 *   --no-package  build only, skip electron-builder
 *   --sign        forwarded to scripts/build/package.mjs
 *   --dry-run     print the plan, change nothing
 */
import {
  runPhaseScript,
  log,
  fail,
  announceMode,
  parseFlag,
  formatDuration,
} from '../_common.mjs';

const SCOPE = 'build:all';

async function main() {
  announceMode(SCOPE);
  log.section(SCOPE, 'Full build pipeline');

  const started = Date.now();
  const noPackage = parseFlag('no-package') === true;

  await runPhaseScript('scripts/build/renderer.mjs');
  await runPhaseScript('scripts/build/electron.mjs');

  if (noPackage) {
    log.warn(SCOPE, 'skipping package step (--no-package)');
  } else {
    const forward = [];
    for (const flag of ['target', 'sign']) {
      const value = parseFlag(flag);
      if (value === true) forward.push(`--${flag}`);
      else if (value !== undefined) forward.push(`--${flag}=${value}`);
    }
    await runPhaseScript('scripts/build/package.mjs', forward);
  }

  log.ok(SCOPE, `build pipeline complete in ${formatDuration(Date.now() - started)}`);
}

main().catch(fail(SCOPE));

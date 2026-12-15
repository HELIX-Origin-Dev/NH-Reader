#!/usr/bin/env node
/**
 * Scripts lane — dry-run contract tests for the repo's script entry
 * points (`tests/scripts/`). Thin wrapper over vitest with the scripts
 * config, mirroring `unit.mjs`.
 *
 * Usage:
 *   node scripts/test/scripts.mjs [pattern...] [--dry-run]
 */
import { run, log, fail, announceMode, formatDuration, positionalArgs } from '../_common.mjs';

const SCOPE = 'test:scripts';

async function main() {
  announceMode(SCOPE);
  log.section(SCOPE, 'Script dry-run contracts');
  const forward = process.argv.slice(2).filter((a) => a !== '--dry-run');
  const patterns = positionalArgs();
  if (patterns.length) log.step(SCOPE, `filter: ${patterns.join(', ')}`);
  log.step(SCOPE, 'runner: vitest (scripts lane)');

  const started = Date.now();
  await run('vitest', ['run', '--config', 'vitest.scripts.config.mts', ...forward]);
  log.ok(SCOPE, `scripts lane passed in ${formatDuration(Date.now() - started)}`);
}

main().catch(fail(SCOPE));

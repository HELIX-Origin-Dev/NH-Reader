#!/usr/bin/env node
/**
 * Run the test suite with useful reporting.
 *
 * Thin wrapper over the native runner (`vitest run`) so the entry point stays
 * consistent with the rest of `scripts/` while still exposing the runner's own
 * flags. Anything unrecognised is forwarded verbatim.
 *
 * Usage:
 *   node scripts/test/unit.mjs [pattern...] [runner flags] [--dry-run]
 *
 * Examples:
 *   node scripts/test/unit.mjs                       # whole suite
 *   node scripts/test/unit.mjs core                  # match "core"
 *   node scripts/test/unit.mjs --watch               # forwarded to vitest
 */
import { run, log, fail, announceMode, formatDuration, positionalArgs, DRY_RUN } from '../_common.mjs';

const SCOPE = 'test:unit';

async function main() {
  announceMode(SCOPE);
  log.section(SCOPE, 'Test suite');

  // Forward everything after the script name straight to the runner, except
  // our own `--dry-run` which is consumed by _common.mjs.
  const forward = process.argv.slice(2).filter((a) => a !== '--dry-run');
  const patterns = positionalArgs();

  if (patterns.length) log.step(SCOPE, `filter: ${patterns.join(', ')}`);
  log.step(SCOPE, 'runner: vitest');

  const started = Date.now();
  try {
    await run('vitest', ['run', ...forward]);
    log.ok(SCOPE, `suite passed in ${formatDuration(Date.now() - started)}`);
  } catch (err) {
    log.error(SCOPE, `suite FAILED after ${formatDuration(Date.now() - started)}`);
    throw err;
  }
}

main().catch(fail(SCOPE));

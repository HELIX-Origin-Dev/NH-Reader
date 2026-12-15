#!/usr/bin/env node
/**
 * Development Electron main process.
 *
 * Compiles `src/main`, `src/preload` and `src/shared` in watch mode, then
 * launches the app against the Vite dev server. In `--prod` mode it runs the
 * already-built output instead and does no compiling.
 *
 * Usage:
 *   node scripts/dev/electron.mjs [--prod] [--url=http://localhost:5174] [--restart]
 *
 * Flags:
 *   --prod        run the built app (no watch, no dev server)
 *   --url=<u>     renderer dev-server URL (default: http://localhost:5174)
 *   --restart     relaunch Electron whenever main-process code changes
 */
import path from 'node:path';
import {
  run,
  spawnBackground,
  killTree,
  log,
  fail,
  announceMode,
  parseFlag,
  exists,
  ROOT_DIR,
} from '../_common.mjs';

const SCOPE = 'dev:electron';

const ELECTRON_ENTRY = path.join(ROOT_DIR, 'dist-electron', 'main', 'index.js');

function launchElectron(env) {
  log.step(SCOPE, `launching ${path.relative(ROOT_DIR, ELECTRON_ENTRY)}`);
  return spawnBackground('electron', [ELECTRON_ENTRY], { env });
}

async function main() {
  announceMode(SCOPE);
  log.section(SCOPE, 'Dev electron');

  const prod = parseFlag('prod') === true;
  const devUrl = String(parseFlag('url', 'http://localhost:5174'));
  const restartOnChange = parseFlag('restart') === true;

  if (prod) {
    log.step(SCOPE, 'production mode — running built output');
    if (!exists(ELECTRON_ENTRY)) {
      throw new Error(
        `Built entry not found: ${path.relative(ROOT_DIR, ELECTRON_ENTRY)}\n` +
          `Run scripts/build/all.mjs first, or drop --prod for the dev loop.`
      );
    }
    await run('electron', [ELECTRON_ENTRY]);
    return;
  }

  if (!exists('tsconfig.electron.json')) {
    throw new Error('tsconfig.electron.json not found — cannot start the main-process dev loop');
  }

  log.step(SCOPE, `renderer: ${devUrl}`);
  log.step(SCOPE, 'compiling main/preload/shared in watch mode');

  // tsc --watch never exits on its own, so it runs in the background and we
  // watch its output for the first successful compile before launching.
  const compiler = spawnBackground('tsc', ['-p', 'tsconfig.electron.json', '--watch', '--preserveWatchOutput']);

  let electron = null;
  let launched = false;

  const tryLaunch = () => {
    if (launched && !restartOnChange) return;
    if (!exists(ELECTRON_ENTRY)) return;

    if (electron && restartOnChange) {
      log.step(SCOPE, 'code changed — restarting Electron');
      killTree(electron);
      electron = null;
    }
    if (!electron) {
      electron = launchElectron({
        ...process.env,
        ELECTRON_RENDERER_URL: devUrl,
        NODE_ENV: 'development',
      });
      launched = true;
    }
  };

  // Poll for the compiled entry rather than parsing tsc output, which changes
  // with TypeScript versions.
  const poll = setInterval(tryLaunch, 500);

  const shutdown = () => {
    clearInterval(poll);
    killTree(electron);
    killTree(compiler);
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  compiler.on('exit', (code) => {
    clearInterval(poll);
    killTree(electron);
    if (code !== 0) log.error(SCOPE, `tsc exited with code ${code}`);
    process.exit(code ?? 0);
  });

  electron?.on?.('exit', (code) => {
    if (!restartOnChange) {
      clearInterval(poll);
      killTree(compiler);
      process.exit(code ?? 0);
    }
  });

  log.step(SCOPE, 'Ctrl+C to stop');
}

main().catch(fail(SCOPE));

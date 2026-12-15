#!/usr/bin/env node
/**
 * CDP smoke lane — drives the real Electron renderer over the Chrome
 * DevTools Protocol (`tests/cdp/`).
 *
 * Launcher responsibilities (tests only connect):
 *   1. Build main/preload so the launched app matches `src/`.
 *   2. Start the Vite renderer on :5174.
 *   3. Launch Electron with `--remote-debugging-port` and an isolated
 *      `--user-data-dir` profile under `.cache/cdp-profile` (clean
 *      settings/library per run; removed afterwards).
 *   4. Run vitest with `vitest.cdp.config.mts`.
 *   5. Tear down both child trees.
 *
 * This lane is host-only by design (it needs a GUI Electron + network):
 * the dual-platform gate remains the unit suite on Windows + Linux VM.
 * Nothing here runs in CI yet.
 *
 * Usage:
 *   node scripts/test/cdp.mjs [pattern...] [--port=9222] [--dry-run]
 *   node scripts/test/cdp.mjs --packaged       packaged-binary mode:
 *                                              full build + package, then
 *                                              tests/cdp/packaged.test.ts
 *                                              against the shipped layout
 *
 * Values (port, gallery, timeouts) resolve flag > `tests/test.ini` >
 * built-in default, and reach the suites as NH_TEST_* env vars — tests
 * never hardcode them.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  ROOT_DIR,
  announceMode,
  DRY_RUN,
  exists,
  fail,
  formatDuration,
  fromRoot,
  killTree,
  log,
  parseFlag,
  run,
  runPhaseScript,
  spawnBackground,
} from '../_common.mjs';
import { parseIni } from './ini.mjs';

const SCOPE = 'test:cdp';
const RENDERER_URL = 'http://localhost:5174';
const PROFILE_DIR = fromRoot('.cache', 'cdp-profile');

async function waitForHttp(url, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Not up yet.
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`renderer did not come up at ${url} within ${timeoutMs}ms`);
}

async function waitForCdp(port, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) return;
    } catch {
      // Not up yet.
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`CDP endpoint did not come up on port ${port} within ${timeoutMs}ms`);
}

/** Current CDP targets on the port, or null when nothing is listening. */
async function fetchCdpList(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Guard against attaching to the wrong app. A surviving Electron from
 * an earlier CDP run (teardown is best-effort on Windows) keeps the
 * port bound: the freshly spawned instance then fails to bind, and
 * tests would silently drive the stale instance — with its in-memory
 * settings/auth from a previous run — instead of the isolated one.
 * Preflight refuses to start over a live port, and post-spawn we
 * verify the serving target is the renderer we just launched.
 */
async function assertPortFree(port) {
  const list = await fetchCdpList(port);
  if (list) {
    throw new Error(
      `CDP port ${port} is already serving an Electron instance — close stale app/test windows and retry ` +
        `(refusing to attach to a foreign instance)`
    );
  }
}

async function assertCdpIdentity(port, marker) {
  const list = await fetchCdpList(port);
  const hit = Array.isArray(list) && list.some((t) => typeof t.url === 'string' && t.url.includes(marker));
  if (!hit) {
    throw new Error(
      `CDP endpoint on port ${port} is not serving the expected renderer (no target URL containing "${marker}") — ` +
        `refusing to run against a foreign instance`
    );
  }
}

async function waitForPortFree(port, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await fetchCdpList(port)) === null) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

/** Electron binary via the package CLI shim (same resolution as dev). */
function electronExe() {
  return 'electron';
}

/** Packaged binary path for the host platform (mirrors build/package.mjs). */
function packagedExe() {
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  if (process.platform === 'win32') {
    return fromRoot('build', 'release', `win-${arch}`, 'NH Reader.exe');
  }
  if (process.platform === 'darwin') {
    return fromRoot('build', 'release', `mac-${arch}`, 'NH Reader.app', 'Contents', 'MacOS', 'NH Reader');
  }
  return fromRoot('build', 'release', `linux-${arch}`, 'nh-reader');
}

/**
 * Org-root auth lookup (local-only files, never committed). Auth values
 * (`NH_API_KEY`, `NH_TEST_PIN`) live in the org root's `auth.env` — kept
 * separate from `.env` so they can never be swept into GitHub org
 * secrets; `.env` is still checked as a fallback while entries are
 * being moved over. Values pass only into the vitest process env —
 * never logged, never written to any repo file. Absent → the suites
 * that need them skip cleanly.
 */
function readOrgEnvValue(name) {
  if (process.env[name]) return process.env[name];
  for (const file of ['auth.env', '.env']) {
    const envPath = path.resolve(ROOT_DIR, '..', '..', file);
    if (!fs.existsSync(envPath)) continue;
    const parsed = parseIni(fs.readFileSync(envPath, 'utf8'));
    const value = parsed[name]?.trim().replace(/^["']|["']$/g, '');
    if (value) return value;
  }
  return undefined;
}

async function main() {
  announceMode(SCOPE);
  log.section(SCOPE, 'CDP smoke tests (real Electron renderer)');
  const iniPath = fromRoot('tests', 'test.ini');
  const ini = exists(iniPath) ? parseIni(fs.readFileSync(iniPath, 'utf8')) : {};
  const port = Number(parseFlag('port', ini.port ?? '9222'));
  const gallery = String(parseFlag('gallery', ini.gallery ?? 'popular-first'));
  const timeoutMs = String(parseFlag('timeout', ini.timeoutMs ?? '30000'));
  const packaged = parseFlag('packaged') === true;
  const forward = process.argv
    .slice(2)
    .filter(
      (a) =>
        a !== '--dry-run' &&
        a !== '--packaged' &&
        a !== '--no-fuses' &&
        !a.startsWith('--port') &&
        !a.startsWith('--gallery') &&
        !a.startsWith('--timeout')
    );

  if (DRY_RUN) {
    log.info(
      SCOPE,
      packaged
        ? 'dry-run: would build + package, launch packaged binary (isolated profile), run packaged CDP tests'
        : 'dry-run: would build, start vite + electron (isolated profile), run vitest cdp lane'
    );
    return;
  }

  const started = Date.now();
  let vite = null;
  let electron = null;
  try {
    if (packaged) {
      log.step(SCOPE, 'building + packaging (full pipeline)');
      await runPhaseScript('scripts/build/all.mjs', parseFlag('no-fuses') === true ? ['--no-fuses'] : []);
    } else {
      log.step(SCOPE, 'building main/preload/renderer');
      await runPhaseScript('scripts/build/all.mjs', ['--no-package']);
    }

    await assertPortFree(port);

    // Windows keeps brief locks on Chromium profile files after exit;
    // a single-shot rm leaves a partially-deleted profile behind (with
    // settings/vault intact) and the next run silently reuses it.
    // Retry through the transient locks, then verify it is really gone.
    if (exists(PROFILE_DIR)) {
      fs.rmSync(PROFILE_DIR, { recursive: true, force: true, maxRetries: 12, retryDelay: 500 });
    }
    if (exists(PROFILE_DIR)) {
      throw new Error(
        `isolated CDP profile at ${PROFILE_DIR} could not be removed (locked by a stale process?) — close app/test windows and retry`
      );
    }
    fs.mkdirSync(PROFILE_DIR, { recursive: true });

    if (packaged) {
      const exe = packagedExe();
      log.step(SCOPE, `packaged binary (CDP :${port}, isolated profile)`);
      electron = spawnBackground(exe, [
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${PROFILE_DIR}`,
      ], { env: { NH_DATA_ROOT: PROFILE_DIR }, stdio: 'ignore' });
    } else {
      log.step(SCOPE, `renderer on ${RENDERER_URL}`);
      vite = spawnBackground(process.execPath, [fromRoot('scripts', 'dev', 'renderer.mjs')]);
      await waitForHttp(`${RENDERER_URL}/`);

      const exe = electronExe();
      log.step(SCOPE, `electron (CDP :${port}, isolated profile)`);
      electron = spawnBackground(exe, [
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${PROFILE_DIR}`,
        fromRoot('dist-electron', 'main', 'index.js'),
      ], {
        env: { ELECTRON_RENDERER_URL: RENDERER_URL, NH_DATA_ROOT: PROFILE_DIR },
        stdio: 'ignore',
      });
    }
    await waitForCdp(port);
    await assertCdpIdentity(port, packaged ? 'index.html' : '5174');

    const envKey = readOrgEnvValue('NH_API_KEY');
    const testPin = readOrgEnvValue('NH_TEST_PIN');
    log.step(SCOPE, envKey ? 'authenticated suite: NH_API_KEY present' : 'authenticated suite: no env key (skips)');
    log.step(SCOPE, testPin ? 'pin-lock suite: NH_TEST_PIN present' : 'pin-lock suite: no test PIN (skips)');
    log.step(SCOPE, 'runner: vitest (cdp lane)');
    const files = packaged && forward.length === 0 ? ['tests/cdp/packaged.test.ts'] : forward;
    await run('vitest', ['run', '--config', 'vitest.cdp.config.mts', ...files], {
      env: {
        NH_CDP_PORT: String(port),
        NH_TEST_GALLERY: gallery,
        NH_TEST_TIMEOUT_MS: timeoutMs,
        ...(packaged ? { NH_PACKAGED: '1' } : {}),
        ...(envKey ? { NH_API_KEY: envKey } : {}),
        ...(testPin ? { NH_TEST_PIN: testPin } : {}),
      },
    });
    log.ok(SCOPE, `CDP lane passed in ${formatDuration(Date.now() - started)}`);
  } finally {
    if (electron) killTree(electron);
    if (vite) killTree(vite);
    // A survivor would poison the next run's preflight/attach — surface
    // it loudly instead of letting it linger silently.
    if (electron || vite) {
      const free = await waitForPortFree(port);
      if (!free) {
        log.error(
          SCOPE,
          `CDP port ${port} still serving after teardown — a stale Electron survived; close it before the next CDP run`
        );
      }
    }
    try {
      if (exists(PROFILE_DIR)) {
        fs.rmSync(PROFILE_DIR, { recursive: true, force: true, maxRetries: 12, retryDelay: 500 });
      }
    } catch (err) {
      log.error(SCOPE, `could not remove CDP profile: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

main().catch(fail(SCOPE));

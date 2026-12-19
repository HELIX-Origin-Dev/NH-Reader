#!/usr/bin/env node
/**
 * CDP smoke driver — launches the built app (or a packaged exe) with
 * `--remote-debugging-port` and an isolated data root, drives the renderer
 * over the Chrome DevTools Protocol, runs scenario assertions, and captures
 * a screenshot. Local verification only (needs a display); not part of CI.
 *
 * Usage:
 *   node scripts/check/cdp-smoke.mjs [--entry=<path to dist-electron/main/index.js>]
 *                                     [--exe=<path to packaged exe>]
 *                                     [--port=9223] [--screenshot=<path>]
 *                                     [--dry-run]
 *   npm run check:cdp
 *
 * Defaults: entry `dist-electron/main/index.js`, port 9223,
 * screenshot `build/cdp-smoke.png`. The data root is a fresh temp dir
 * (via NH_DATA_ROOT) removed afterwards; the app process tree is killed.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT_DIR, DRY_RUN, announceMode, parseFlag, log, fail, killTree } from '../_common.mjs';
import { ensureDevElectronIcon } from '../_iconStamp.mjs';

const SCOPE = 'cdp-smoke';
const ENTRY = parseFlag('entry', path.join(ROOT_DIR, 'dist-electron', 'main', 'index.js'));
const EXE = parseFlag('exe', '');
const PORT = Number(parseFlag('port', '9223'));
const SCREENSHOT = parseFlag('screenshot', path.join(ROOT_DIR, 'build', 'cdp-smoke.png'));
const DATA_ENV = 'NH_DATA_ROOT';
const DATA_ROOT = path.join(os.tmpdir(), `cdp-smoke-nh-${Date.now()}`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForPageTarget(timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      if (res.ok) {
        const targets = await res.json();
        const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) return page;
      }
    } catch {
      // not up yet
    }
    await sleep(250);
  }
  throw new Error('CDP target never appeared');
}

class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (!msg.id || !this.pending.has(msg.id)) return;
      const { resolve, reject } = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    });
  }
  call(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression) {
    const result = await this.call('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.text || 'evaluation failed');
    }
    return result.result.value;
  }
}

async function waitFor(cdp, expression, label, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (await cdp.evaluate(expression)) return;
    } catch {
      // page may be navigating; keep polling
    }
    await sleep(300);
  }
  throw new Error(`timed out waiting for: ${label}`);
}

const failures = [];
function check(condition, label) {
  if (condition) log.ok(SCOPE, label);
  else {
    failures.push(label);
    log.error(SCOPE, `FAIL: ${label}`);
  }
}

async function scenario(cdp) {
  // Dashboard renders with the dock (Dashboard/Discover/Search/Library/Settings).
  await waitFor(
    cdp,
    `[...document.querySelectorAll('button')].some((b) => b.getAttribute('aria-label') === 'Dashboard')`,
    'dock rendered'
  );
  check(true, 'dashboard rendered');

  const dockLabels = await cdp.evaluate(
    `[...document.querySelectorAll('button')].map((b) => b.getAttribute('aria-label')).filter(Boolean)`
  );
  log.info(SCOPE, `dock: ${dockLabels.join(', ')}`);
  for (const expected of ['Dashboard', 'Discover', 'Search & Browse', 'Library', 'Settings']) {
    check(dockLabels.includes(expected), `dock button: ${expected}`);
  }

  const headingBefore = await cdp.evaluate(`document.querySelector('h1')?.textContent ?? ''`);
  await cdp.evaluate(`[...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Settings')?.click()`);
  await waitFor(
    cdp,
    `document.querySelector('h1')?.textContent?.includes('Settings') === true || (document.querySelector('h1')?.textContent ?? '') !== ${JSON.stringify(headingBefore)}`,
    'settings route responded'
  );
  check(true, 'settings route responded');

  await cdp.evaluate(`[...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Library')?.click()`);
  await waitFor(cdp, `document.querySelector('h1')?.textContent?.includes('Library') === true`, 'Library heading');
  check(true, 'library route responded');
}

async function main() {
  announceMode(SCOPE);
  if (EXE) {
    if (!fs.existsSync(EXE)) throw new Error(`--exe must exist (got: ${EXE})`);
  } else if (!fs.existsSync(ENTRY)) {
    throw new Error(`entry not found (got: ${ENTRY}) — build first or pass --exe`);
  }
  if (DRY_RUN) {
    log.info(SCOPE, `would launch ${EXE || ENTRY} on port ${PORT} with ${DATA_ENV}=${DATA_ROOT}, screenshot to ${SCREENSHOT}`);
    return;
  }

  let child;
  fs.mkdirSync(DATA_ROOT, { recursive: true });
  if (EXE) {
    child = spawn(EXE, [`--remote-debugging-port=${PORT}`], {
      stdio: 'ignore',
      env: { ...process.env, [DATA_ENV]: DATA_ROOT },
    });
  } else {
    ensureDevElectronIcon(ROOT_DIR, 'NH Reader', log, SCOPE);
    const electronCli = path.join(ROOT_DIR, 'node_modules', 'electron', 'cli.js');
    if (!fs.existsSync(electronCli)) throw new Error(`electron cli not found at ${electronCli}`);
    child = spawn(process.execPath, [electronCli, ENTRY, `--remote-debugging-port=${PORT}`], {
      stdio: 'ignore',
      env: { ...process.env, [DATA_ENV]: DATA_ROOT },
    });
  }
  log.info(SCOPE, `launched pid ${child.pid}, port ${PORT}, profile ${DATA_ROOT}`);

  try {
    const target = await waitForPageTarget();
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    const cdp = new CdpClient(ws);
    await cdp.call('Runtime.enable');
    await cdp.call('Page.enable');

    await scenario(cdp);

    const shot = await cdp.call('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(path.dirname(SCREENSHOT), { recursive: true });
    fs.writeFileSync(SCREENSHOT, Buffer.from(shot.data, 'base64'));
    log.info(SCOPE, `screenshot: ${SCREENSHOT}`);
    ws.close();
  } finally {
    killTree(child);
    fs.rmSync(DATA_ROOT, { recursive: true, force: true });
  }

  if (failures.length) throw new Error(`CDP smoke assertions failed: ${failures.join('; ')}`);
  log.ok(SCOPE, 'PASS');
}

main().catch(fail(SCOPE));

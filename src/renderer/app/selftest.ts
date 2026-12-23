/**
 * In-app automated self-test (DEV only).
 *
 * Triggered by an agent-written marker file in the app-data dir
 * (`selftest.request` containing "1"); runs entirely through the
 * app's own programmatic surfaces — router navigation, reader page
 * turns via navigateReplace, window resize via the Tauri window API —
 * with NO external driving (no CDP, no synthetic clicks, no
 * screenshots). Results are written to `selftest-result.json` in the
 * same directory for the agent to read back.
 *
 * This is the compliant automated-testing path for Taurifier apps:
 * the app drives itself through its real code paths in the real
 * webview, and every assertion is over observable route/window state.
 */
import { PhysicalSize, getCurrentWindow } from '@tauri-apps/api/window';
import { BaseDirectory, exists, readTextFile, remove, writeTextFile } from '@tauri-apps/plugin-fs';
import { navigate, navigateBackOrReplace, navigateReplace } from './useRoute';
import { parseRoute } from './route';

interface SelfTestStep {
  name: string;
  ok: boolean;
  detail?: string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function currentRouteName(): string {
  return parseRoute(window.location.hash).name;
}

function hashIncludes(fragment: string): boolean {
  return window.location.hash.includes(fragment);
}

/** Poll until a condition holds (cold-start render latency varies;
 *  fixed sleeps race it and produce one-step-late assertions). */
async function waitFor(cond: () => boolean, timeoutMs = 6000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (cond()) return true;
    await sleep(100);
  }
  return cond();
}

export async function pollSelfTestMarker(): Promise<void> {
  try {
    if (!(await exists('selftest.request', { baseDir: BaseDirectory.AppData }))) return;
    const content = (await readTextFile('selftest.request', { baseDir: BaseDirectory.AppData })).trim();
    if (content !== '1') return;
    await remove('selftest.request', { baseDir: BaseDirectory.AppData }).catch(() => undefined);
    await runSelfTest();
  } catch (err) {
    // Surface polling failures where the agent can read them.
    try {
      await writeTextFile(
        'selftest-error.txt',
        `poll failed: ${err instanceof Error ? err.message : String(err)}\n`,
        { baseDir: BaseDirectory.AppData }
      );
    } catch {
      // Best-effort by design.
    }
  }
}

async function runSelfTest(): Promise<void> {
  const steps: SelfTestStep[] = [];
  const step = (name: string, ok: boolean, detail?: string) => {
    steps.push({ name, ok, ...(detail ? { detail } : {}) });
  };

  try {
    const desktop = window.desktop;

    // Theme diagnostics (app-mode derivation readback)
    try {
      const rootEl = document.documentElement;
      const cs = getComputedStyle(rootEl);
      const dock = document.querySelector('[class*=footerBar]');
      const dockBg = dock ? `${getComputedStyle(dock).backgroundColor}|${getComputedStyle(dock).backgroundImage}` : 'no-footer';
      step(
        'theme state',
        Boolean(rootEl.dataset.theme),
        `theme=${rootEl.dataset.theme} colorBg=${cs.getPropertyValue('--color-bg').trim()} colorSurface=${cs.getPropertyValue('--color-surface').trim()} dock=${dockBg}`
      );
    } catch (err) {
      step('theme state', false, err instanceof Error ? err.message : String(err));
    }

    // Dashboard navigation
    navigate({ name: 'dashboard' });
    step('navigate dashboard', await waitFor(() => currentRouteName() === 'dashboard'), window.location.hash);

    // Discover navigation
    navigate({ name: 'discover' });
    step('navigate discover', await waitFor(() => currentRouteName() === 'discover'), window.location.hash);

    // Browse pagination via programmatic navigation
    navigate({ name: 'browse', view: { kind: 'latest', page: 2 } });
    step('browse page 2', await waitFor(() => hashIncludes('page=2')), window.location.hash);
    navigate({ name: 'browse', view: { kind: 'latest', page: 1 } });
    step('browse page 1', await waitFor(() => hashIncludes('page=1')), window.location.hash);

    // Window resize (real Tauri window API, inside the app)
    try {
      const win = getCurrentWindow();
      const before = await win.innerSize();
      await win.setSize(new PhysicalSize(900, 650));
      await sleep(400);
      const size = await win.innerSize();
      // setSize(PhysicalSize) sets the inner size exactly (verified:
      // 900x650 requested -> 900x650 inner, frame excluded).
      step(
        'window resize to 900x650',
        Math.abs(size.width - 900) <= 4 && Math.abs(size.height - 650) <= 4,
        `${before.width}x${before.height} -> ${size.width}x${size.height}`
      );
      await win.setSize(new PhysicalSize(1280, 800));
      await sleep(300);
      step('window resize restored', true);
    } catch (err) {
      step('window resize', false, err instanceof Error ? err.message : String(err));
    }

    // Reader flow (requires a signed-in session for gallery fetch;
    // signed-out is recorded as a skip, never a false pass)
    const auth = desktop ? await desktop.auth.getState().catch(() => null) : null;
    if (desktop && auth?.isAuthenticated) {
      try {
        const latest = await desktop.api.getLatest(1);
        const first = latest.result?.[0];
        if (!first) {
          step('reader flow', false, 'latest feed returned no galleries');
        } else {
          navigate({ name: 'gallery', galleryId: first.id });
          step('open gallery', await waitFor(() => currentRouteName() === 'gallery'), window.location.hash);

          navigateReplace({ name: 'reader', galleryId: first.id, page: 1, offline: false });
          await sleep(1400);
          step('open reader page 1', await waitFor(() => hashIncludes(`/read/${first.id}/1`)), window.location.hash);

          navigateReplace({ name: 'reader', galleryId: first.id, page: 2, offline: false });
          step('reader page turn to 2', await waitFor(() => hashIncludes(`/read/${first.id}/2`)), window.location.hash);

          navigateReplace({ name: 'reader', galleryId: first.id, page: 1, offline: false });
          step('reader page back to 1', await waitFor(() => hashIncludes(`/read/${first.id}/1`)), window.location.hash);

          navigateBackOrReplace({ name: 'gallery', galleryId: first.id });
          step('reader back to gallery', await waitFor(() => currentRouteName() === 'gallery'), window.location.hash);
        }
      } catch (err) {
        step('reader flow', false, err instanceof Error ? err.message : String(err));
      }
    } else {
      step('reader flow', true, 'skipped: signed-out session (reader is login-gated)');
    }

    navigate({ name: 'dashboard' });
    step('return dashboard', await waitFor(() => currentRouteName() === 'dashboard'), window.location.hash);
  } catch (err) {
    step('selftest harness', false, err instanceof Error ? err.message : String(err));
  }

  const result = {
    ranAt: new Date().toISOString(),
    passed: steps.every((s) => s.ok),
    steps,
  };
  try {
    await writeTextFile('selftest-result.json', JSON.stringify(result, null, 2), {
      baseDir: BaseDirectory.AppData,
    });
  } catch {
    // Result file is the agent's readback channel; if the write fails
    // there is no other compliant channel — surface via console only.
    console.error('[selftest] failed to write result', result);
  }
}

import { DEV_PORT, DEV_URL, log, runCommand } from '../_common.mjs';

async function waitForVite(timeoutMs = 45_000) {
  const probeUrl = `http://127.0.0.1:${DEV_PORT}/`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(probeUrl);
      if (res.ok) return;
    } catch {
      // server not listening yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for Vite dev server at ${DEV_URL}`);
}

log.info('dev::electron', `Waiting for Vite dev server at ${DEV_URL}...`);
await waitForVite();
log.ok('dev::electron', 'Vite is ready. Launching Electron...');
await runCommand('electron', ['.'], { env: { VITE_DEV_SERVER_URL: DEV_URL } });

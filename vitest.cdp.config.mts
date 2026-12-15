import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Vitest configuration for the CDP smoke lane (`tests/cdp/`).
 *
 * These tests drive the real Electron renderer over the Chrome DevTools
 * Protocol. They are deliberately NOT part of the unit suite: the unit
 * config only includes `tests/unit/**`, and this lane needs a launched
 * app (the launcher script owns Vite + Electron + isolated profile).
 *
 * Run it:  node scripts/test/cdp.mjs
 */
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src/renderer'),
      '@shared': path.resolve(__dirname, 'src/shared'),
    },
  },

  test: {
    include: ['tests/cdp/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    environment: 'node',

    // Live-app tests: boot waits, network feeds and scroll settling take
    // far longer than unit tests; the timeouts reflect that honestly.
    testTimeout: 180_000,
    hookTimeout: 90_000,
    teardownTimeout: 10_000,

    // One shared app instance: files run sequentially, never in parallel.
    fileParallelism: false,
    sequence: { concurrent: false },

    reporters: ['default'],
  },
});

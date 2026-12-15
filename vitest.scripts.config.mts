import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Vitest configuration for the scripts lane (`tests/scripts/`): dry-run
 * contract tests that spawn the repo's own script entry points.
 * Launched via `scripts/test/scripts.mjs` (dispatched by `tests/run.mjs`).
 */
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src/renderer'),
      '@shared': path.resolve(__dirname, 'src/shared'),
    },
  },

  test: {
    include: ['tests/scripts/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    environment: 'node',
    // Dry-run invocations spawn nested node processes; generous bounds.
    testTimeout: 180_000,
    hookTimeout: 60_000,
    reporters: ['default'],
  },
});

import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Vitest configuration for the `tests/` suite project.
 *
 * The suite is self-contained at the repo root and organised by test type
 * (`unit/`, later `integration/`, `component/`, …) rather than mirroring the
 * source tree, so a new test is placed by what it verifies, not by where the
 * code lives. Shared fixtures and helpers live in `tests/helpers`.
 *
 * This config is the unit lane only (`tests/unit/**`). The CDP smoke lane
 * (`tests/cdp/**`, real Electron over DevTools) has its own config
 * (`vitest.cdp.config.mts`) and launcher (`scripts/test/cdp.mjs`).
 *
 * Run everything:        vitest run
 * One area:              vitest run unit/cdn
 * One test:              vitest run -t "mirror rotation"
 * Watch:                 vitest
 */
export default defineConfig({
  resolve: {
    // Match the application's import aliases so tests and source agree.
    alias: {
      '@': path.resolve(__dirname, 'src/renderer'),
      '@shared': path.resolve(__dirname, 'src/shared'),
    },
  },

  test: {
    include: ['tests/unit/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    environment: 'node',

    // Fail fast on a leaked timer or an unresolved promise rather than
    // letting the run hang until the CI timeout.
    testTimeout: 10_000,
    hookTimeout: 10_000,
    teardownTimeout: 5_000,

    // Assert in a deterministic order and report clearly.
    reporters: ['default'],
    clearMocks: true,
    restoreMocks: true,

    coverage: {
      provider: 'v8',
      include: ['src/shared/**', 'src/main/**'],
      reportsDirectory: 'coverage',
    },
  },
});

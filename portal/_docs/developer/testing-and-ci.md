---
title: "Testing & CI"
description: "How NH Reader is built and checked locally: the dev loop, the package.json commands, and the check scripts."
slug: "developer/testing-and-ci"
category: "Developer"
weight: 8
---

## Commands

All tooling lives under `scripts/` (modular `.mjs` entry points backed by
`scripts/_common.mjs`); the `package.json` scripts are thin aliases:

```bash
npm install
npm run dev        # Vite renderer (5174) + Electron dev loop
npm run build      # renderer bundle + main/preload/shared (no packaging)
npm run start      # run the built app
npm run package    # full pipeline: build → package → Setup installer
npm run clean      # remove dist/, dist-electron/, build/app/, build/installer/
npm run check:cdp  # isolated local CDP boot smoke (scripts/check/cdp-smoke.mjs)
node scripts/check/typecheck.mjs   # both TypeScript projects, no emit
node scripts/check/lint.mjs        # ESLint over src/ and scripts/, warnings fail
```

| Command | Purpose |
| --- | --- |
| `npm run dev` | Vite dev server (5174) + Electron in dev mode (`scripts/dev/start.mjs`) |
| `npm run build` | Renderer bundle + Electron main/preload/shared (`scripts/build/all.mjs --no-package`) |
| `npm run package` | Full ordered pipeline incl. the per-OS distributables and the Windows Setup installer |
| `npm run clean` | Deletes generated build output only (`scripts/clean/dist.mjs`) |
| `npm run check:cdp` | Local-only CDP boot smoke against `dist-electron/main/index.js` (or `--exe`) using an isolated temp profile |
| `scripts/check/typecheck.mjs` | TypeScript check across renderer + Electron/shared |
| `scripts/check/lint.mjs` | ESLint flat config over `src/` and `scripts/` |

There is no in-repo test suite. Verification is typecheck + lint + a clean
build (plus local `npm run check:cdp`, and for packaging changes, a full `npm run package`).

## Workflows

```mermaid
flowchart LR
    Push["Push / PR (src, scripts, configs)"] --> CI["ci.yml → org test gate<br/>validation only (Windows + Linux):<br/>global + typecheck + lint"]
    Tag["Push tag v*"] --> Rel["release.yml<br/>publish notes-only release<br/>with preset platform slots"]
    Rel --> Pkg["Parallel per-platform packaging<br/>Windows (x64 + arm64) &amp; Linux (x64 + arm64)"]
    Pkg --> Attach["Attach version-free assets<br/>+ fill release note slots + SHA256SUMS.txt"]
    Cron["Hourly schedule"] --> Scan["release-scan.yml<br/>backfill only missing assets"]
    Portal["Push (portal/**)"] --> Pages["pages.yml<br/>build portal/_site<br/>+ CNAME + /health"]
    Pages --> Deploy["Deploy to<br/>nh-reader.helix-origin.club"]
```

- **`.github/workflows/ci.yml`:** Thin caller into the org test lab's `test-matrix.yml` with `profile: electron` (validation-only on Windows + Linux: install → global suite → typecheck → lint), path-scoped to `src/**`, `scripts/**`, and root config files — docs/portal-only pushes skip app CI entirely, and branch/PR CI never builds or packages.
- **`.github/workflows/release.yml`:** Publish-first combined release workflow — publishes the GitHub release immediately with changelog-rendered notes and preset platform slots, then parallel per-platform packaging jobs (Windows + Linux, x64 + arm64) build and attach version-free assets as each platform completes, followed by `SHA256SUMS.txt`. macOS remains a source-build target (`npm run package` on macOS).
- **`.github/workflows/release-scan.yml`:** Schedule-only hourly backup that checks the latest release for missing assets and backfills only absent legs.
- **`.github/workflows/pages.yml`:** Builds this Obsidian portal site (`portal/`) with `portal/CNAME` and a generated `/health`, deployed to `nh-reader.helix-origin.club`.
- **`.github/workflows/codeql.yml`:** Static analysis for JavaScript/TypeScript. Failed/cancelled workflow run cleanup is handled org-wide by the org test lab rather than a per-repo workflow.

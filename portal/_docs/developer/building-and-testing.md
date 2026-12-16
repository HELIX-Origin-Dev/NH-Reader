---
title: "Building & Checking"
description: "How NH Reader is built and checked locally: the dev loop, the package.json commands, and the check scripts."
slug: "developer/building-and-testing"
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
node scripts/check/typecheck.mjs   # both TypeScript projects, no emit
node scripts/check/lint.mjs        # ESLint over src/ and scripts/, warnings fail
```

| Command | Purpose |
| --- | --- |
| `npm run dev` | Vite dev server (5174) + Electron in dev mode (`scripts/dev/start.mjs`) |
| `npm run build` | Renderer bundle + Electron main/preload/shared (`scripts/build/all.mjs --no-package`) |
| `npm run package` | Full ordered pipeline incl. the per-OS distributables and the Windows Setup installer |
| `npm run clean` | Deletes generated build output only (`scripts/clean/dist.mjs`) |
| `scripts/check/typecheck.mjs` | TypeScript check across renderer + Electron/shared |
| `scripts/check/lint.mjs` | ESLint flat config over `src/` and `scripts/` |

There is no in-repo test suite. Verification is typecheck + lint + a clean
build (and, for packaging changes, a full `npm run package`).

## Workflows

```mermaid
flowchart LR
    Push["Push to main (src/scripts/configs)"] --> CI["ci.yml → lab gate<br/>validation only:<br/>global + typecheck + lint"]
    Tag["Push tag v*"] --> Rel["release.yml<br/>dispatch ci.yml --ref &lt;tag>"]
    Rel --> TagCI["ci.yml (tag-ref dispatch) → lab gate<br/>electron-package:<br/>full gate + build/package<br/>+ signed installer, upload artifacts"]
    TagCI --> Probe{"CI artifacts<br/>for this SHA?"}
    Probe --> Release["release.yml<br/>reuse CI artifacts<br/>+ SHA256SUMS.txt"]
    Probe -->|no| Build["release.yml fallback<br/>build + sign per-OS"]
    Build --> Release
    Portal["Push (portal/**)"] --> Pages["pages.yml<br/>build portal/_site<br/>+ CNAME + /health"]
    Pages --> Deploy["Deploy to<br/>nh-reader.helix-origin.club"]
```

- **`.github/workflows/ci.yml`:** Thin caller into the lab test gate. Branch/PR pushes run `profile: electron` (validation only: install → global suite → typecheck → lint on Windows/macOS/Linux), path-scoped to `src/**`, `scripts/**`, and root config files — docs/portal-only pushes skip app CI entirely. Packaging is dispatched, not push-triggered: when a `v*` tag is pushed, `release.yml` passes the tag to `ci.yml` as its dispatch ref (`gh workflow run ci.yml --ref <tag>`), and that tag-ref dispatch runs `profile: electron-package` — the full gate plus build, packaging, and the signed Windows installer — uploading per-OS artifacts for the release to reuse. Building/packaging never happens on branch pushes.
- **`.github/workflows/release.yml`:** Probes for a successful CI run at the release commit and reuses its artifacts (no second macOS queue at release time); falls back to building per-OS when none exist. Publishes Windows `.exe` (signed), macOS `.dmg` (ad-hoc signed, not notarized), and Linux `.deb`/AppImage/tarball with `SHA256SUMS.txt` and changelog-rendered notes.
- **`.github/workflows/pages.yml`:** Builds this Obsidian portal site (`portal/`) with `portal/CNAME` and a generated `/health`, deployed to `nh-reader.helix-origin.club`.
- **`.github/workflows/cleanup-runs.yml`:** Prunes failed and cancelled Actions runs weekly or on demand.
- **`.github/workflows/codeql.yml`:** Static analysis for JavaScript/TypeScript.

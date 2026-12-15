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
    Tag["Push tag v*"] --> Release["release.yml<br/>build + sign per-OS installers<br/>+ SHA256SUMS.txt"]
    Push["Push to main (portal/**)"] --> Pages["pages.yml<br/>build portal/_site<br/>+ CNAME + /health"]
    Pages --> Deploy["Deploy to<br/>nh-reader.helix-origin.club"]
```

- **`.github/workflows/release.yml`:** Builds & signs Windows (`.exe`), macOS (`.dmg`), and Linux (`.deb`/tarball) releases with `SHA256SUMS.txt`.
- **`.github/workflows/pages.yml`:** Builds this Obsidian portal site (`portal/`) with `portal/CNAME` and a generated `/health`, deployed to `nh-reader.helix-origin.club`.
- **`.github/workflows/cleanup-runs.yml`:** Prunes failed and cancelled Actions runs weekly or on demand.
- **`.github/workflows/codeql.yml`:** Static analysis for JavaScript/TypeScript.

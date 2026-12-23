---
title: "Setup & Scripts"
description: "Local setup and build commands"
slug: "developer/setup-and-scripts"
category: "Developer"
weight: 8
---

# Local Setup & Modular Scripts

## Prerequisites

- Node.js LTS + npm
- Rust (stable, MSVC toolchain on Windows) for standalone Tauri builds; the Taurifier CLI can also bootstrap its own managed toolchain in its shared cache

## Commands

```bash
npm ci            # install frontend dependencies
npm run dev       # Vite dev server (renderer only, http://localhost:1420)
npm run typecheck # tsc --noEmit
npm run build     # Vite production frontend -> dist/
npm run tauri dev # full Tauri dev shell (src-tauri)
npm run build:app # full app build via Taurifier (global install path)
```

Development loop: `npm run dev` serves the renderer with HMR; `npm run tauri dev` adds the Rust shell. Builds are sequential on this class of dev hardware — never run a build while the dev server is running against the same tree; stop it first.

## Taurifier build (`scripts/build-app.mjs`)

Resolves the Taurifier CLI (`TAURIFIER_CLI` env override, then the global install from `taurifier.tgz`) and builds this repo as its own template (`--template <root>`) with the NH defaults baked in: nhentai internal URLs, external URLs blocked (in-app child windows only), adblocking enabled, tray on, version from `VERSION`, icon from `src-tauri/icons/source.png`. Output goes to `../profile-test/NHReaderApp` (override with `NH_BUILD_OUT`).

## Android manifest patch (`scripts/android/patch-manifest.mjs`)

Idempotent: inits the generated Android project if absent (`tauri android init`), then ensures the INTERNET permission is declared. Runs in the release workflow's Android leg before packaging.

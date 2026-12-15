---
title: "Build & Packaging"
description: "How NH Reader is built and packaged: the ordered pipeline (app build → app package → NSIS engine → Setup shell → single-file exe), folder layout, signing, and test lanes."
slug: "developer/build-and-packaging"
category: "Developer"
weight: 2
---

## Pipeline order (guarded)

The Windows installer embeds the packaged app, so the order is a hard dependency — later steps refuse to run against stale earlier outputs:

```mermaid
flowchart LR
    A["1 · App build<br/>Vite renderer + tsc main"] --> B["2 · App package<br/>build/app/payload/"]
    B --> D["3 · NSIS engine<br/>makensis from payload"]
    D --> E["4 · Setup shell payload<br/>Electron dist + UI asar + engine"]
    E --> F["5 · Single-file exe<br/>launcher stub + payload zip"]
```

Run it all with `npm run package` (`scripts/build/all.mjs` sequences the phases and awaits each before the next). Useful flags: `--no-package` (build only), `--no-installer` (skip the Setup step), `--sign` (sign engine + final exe).

## Step 2 — App packaging (`scripts/build/package.mjs`)

Custom packager (no electron-builder): lockfile-resolved production deps are staged with `dist/` + `dist-electron/`, packed with `@electron/asar`, the Electron binary is copied/renamed, version metadata + icon are stamped with `resedit`, and fuses are flipped (hardened defaults, `--no-fuses` escape hatch). Output is the unpacked layout at `build/app/payload/` — this folder *is* the payload the installer embeds.

The app version comes from the root **`VERSION`** file (the release source of truth, mirrored in `package.json`): it is stamped into the staged manifest (so packaged `app.getVersion()` returns it), the Windows exe version info, and the macOS bundle versions.

## Step 3 — NSIS engine (`src/installer/nsis/engine.nsi`)

A silent-always NSIS script compiled with makensis from the packaged payload. It copies files, writes shortcuts and the uninstall registry entry, and appends milestone lines to a log (`/LOG=`) that the shell tails for status. Custom parameters: `/INSTALLDIR=`, `/DESKTOP=0|1`, `/UNINSTALLKEY=` (reuses the detected key so legacy NSIS installs update in place under one entry). The generated uninstaller (`Uninstall NH Reader.exe`) removes only the install dir — user data handling is the shell's remove-all toggle.

## Steps 4–5 — Setup shell → single-file exe (`scripts/build/installer.mjs`)

The wizard UI lives in `src/installer/` (Electron main/preload/renderer, XP-fluid CSS, system light/dark). The build stages it, assembles a payload from the same Electron dist the app ships (`resources/app.asar` + `resources/engine/NH Reader Setup <version>.exe`), zips the payload, and compiles a small C# launcher stub (`src/installer/launcher/Launcher.cs`) embedding that zip. The final artifact — `build/installer/release/NH-Reader-setup.exe` — is the only file users carry: on run it extracts to `%TEMP%\HELIX-Origin\NH Reader Setup\<stamp>\` (stamp-cached), forwards all arguments (including silent mode), and propagates the exit code. Intermediates live in `build/installer/staging/` and are cleaned after each build. Sidebar/DMG image assets are committed under `src/installer/renderer/assets/`.

## macOS & Linux distributables

From the same pipeline on their native hosts (cross-packaging is refused):

- **macOS:** the `.app` bundle (icon, bundle id, `nhreader` URL scheme) plus a `.dmg` (`build/app/NH-Reader-<version>-macos-<arch>.dmg`) with the app and an Applications symlink, created with `hdiutil`.
- **Linux:** a `.deb` (`nh-reader_<version>_<arch>.deb`, payload under `/opt/nh-reader`, desktop entry + hicolor icons, `/usr/bin/nh-reader` symlink via maintainer scripts) and a portable tarball (`nh-reader-<version>-linux-<arch>.tar.gz`).

## Signing

`--sign` signs the NSIS engine (before embedding) and the final single-file exe with the existing HELIX Origin code-signing certificate via osslsigncode (DigiCert timestamp; password resolved from org env files, passed via `-readpass` file only, never logged). The NSIS-generated uninstaller is currently unsigned — signing it needs the NSIS signing-stub workflow (tracked in `ROADMAP.md`).

## Tests

```bash
node tests/run.mjs --lane=lint      # ESLint over src/, tests/, scripts/
node tests/run.mjs --lane=unit      # vitest unit suite (527 tests)
node tests/run.mjs --lane=scripts   # dry-run contracts for every script
node tests/run.mjs --lane=cdp       # packaged-app CDP smoke (host-only, GUI + network)
node scripts/build/all.mjs          # full build + package + installer
```

The tri-platform gate runs in CI through the org test-lab (`electron` profile on Windows/macOS/Linux); authenticated CDP lanes stay local-only — credentials never enter hosted CI.

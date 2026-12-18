---
title: "Build & Packaging"
description: "How NH Reader is built and packaged: the ordered pipeline (app build → app package → NSIS engine → Setup shell → single-file exe), folder layout, and signing."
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

The wizard UI lives in `src/installer/` (Electron main/preload/renderer, XP-fluid CSS, system light/dark). The build stages it, builds the standalone `app.asar` + NSIS engine (`NH Reader Setup <version>.exe`), zips only the shared Electron runtime (`embedded.zip`), and compiles a small C# launcher stub (`src/installer/launcher/Launcher.cs`) embedding those split resources (`embedded.zip`, `app.asar`, `engine.exe`, `stamp.txt`). The final artifact — `build/installer/release/NH-Reader-setup.exe` — is the only file users carry: on run it caches the Electron runtime under `%LOCALAPPDATA%\HELIX-Origin\NH Reader Setup\runtime-<runtimeStamp>\` (reused across releases on the same Electron version), refreshes the tiny `app.asar` in place, launches the Setup window immediately, unpacks `engine.exe` into `engines/<engineStamp>/` with live progress shown on the Welcome page (gating `Next` until ready; silent `/S` waits automatically), forwards all arguments, and propagates the exit code. Intermediates live in `build/installer/staging/` and are cleaned after each build. Sidebar/DMG image assets are committed under `src/installer/renderer/assets/`.

## macOS & Linux distributables

From the same pipeline on their native hosts (cross-packaging is refused):

- **macOS:** the `.app` bundle (icon, bundle id, `nhreader` URL scheme) plus a `.dmg` (`build/app/NH-Reader-<version>-macos-<arch>.dmg`) with the app and an Applications symlink, created with `hdiutil`. The bundle is ad-hoc signed inside-out per component (nested frameworks/helpers first, then the outer bundle preserving entitlements) — the fuses deep re-sign fails on current macOS codesign. Ad-hoc is required for Apple Silicon to launch at all; it is not notarized, so Gatekeeper warns on first launch.
- **Linux:** a `.deb` (`nh-reader_<version>_<arch>.deb`, payload under `/opt/nh-reader`, desktop entry + hicolor icons, `/usr/bin/nh-reader` symlink via maintainer scripts), a portable tarball (`nh-reader-<version>-linux-<arch>.tar.gz`), and an AppImage (`nh-reader-<version>-x86_64.AppImage`: payload under `usr/`, `AppRun` launcher, desktop entry, AppStream metainfo in `usr/share/metainfo/` for software centers, produced with `appimagetool` resolved via `APPIMAGETOOL`/cache/download).

## Android standalone APK (`scripts/build/android.mjs`)

Builds the Vite renderer into `dist/`, runs `npx cap sync android`, and compiles the standalone Android APK (`com.helixorigin.nhreader`) via Gradle (`build/app/nh-reader-android.apk`). `@capacitor/*` packages live strictly in `devDependencies` so Electron desktop builds remain isolated. Release keystore signing activates automatically in `release.yml` / `release-scan.yml` when `ANDROID_KEYSTORE_BASE64` and its org signing secrets are configured, or emits an unsigned debug/testing APK with a workflow warning when unset.

## Signing

`--sign` signs the NSIS engine (before embedding) and the final single-file exe with the existing HELIX Origin code-signing certificate via osslsigncode (DigiCert timestamp; password via `-readpass` file only, never logged). The certificate is **repo-scoped**: builds resolve it from the repo-local gitignored `signing/certs/` copy (or `HELIX_CODESIGN_PFX` env) — repo scripts never reference the org root, which is local-only and may move. CI uses the org GitHub secret instead (same cert, so SmartScreen reputation accumulates on the published artifact). The NSIS-generated uninstaller is currently unsigned — signing it needs the NSIS signing-stub workflow (tracked in `ROADMAP.md`).

## Checks

```bash
node scripts/check/typecheck.mjs    # both TypeScript projects
node scripts/check/lint.mjs         # ESLint over src/ and scripts/
node scripts/build/all.mjs          # full build + package + installer
node scripts/build/all.mjs --dry-run  # print the full nested plan, change nothing
npm run check:cdp                   # boot smoke over CDP (local, needs a display)
```

Installer verification uses the engine dry-run (`HELIX_INSTALL_DRYRUN=1`): it resolves and logs the target, exits 0, and changes nothing on disk. Temp-target real installs are **not** verification (zero-mutation rule).

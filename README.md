<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/HELIX-Origin-Dev/NH-Reader/main/.github/branding/banners/readme-banner-1280x320-light.stamped.png">
    <img src="https://raw.githubusercontent.com/HELIX-Origin-Dev/NH-Reader/main/.github/branding/banners/readme-banner-1280x320-dark.stamped.png" alt="NH Reader Banner" width="100%">
  </picture>
</p>

# NH Reader

<p>
  <a href="https://github.com/HELIX-Origin-Dev/NH-Reader/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/HELIX-Origin-Dev/NH-Reader/ci.yml?branch=main&amp;label=CI&amp;style=plastic&amp;labelColor=090b12" alt="CI" height="22" /></a>
  <a href="https://nh-reader.helix-origin.club/"><img src="https://img.shields.io/github/actions/workflow/status/HELIX-Origin-Dev/NH-Reader/pages.yml?branch=main&amp;label=Docs&amp;style=plastic&amp;labelColor=090b12" alt="Docs" height="22" /></a>
  <a href="https://github.com/HELIX-Origin-Dev/NH-Reader/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-38bdf8?style=plastic&amp;labelColor=090b12" alt="License: MIT" height="22" /></a>
</p>

Cross-platform nhentai reader for [nhentai.net](https://nhentai.net/), built with [Taurifier](https://github.com/HELIX-Origin-Dev/Taurifier) (Tauri v2 native webviews + React).

NH Reader replaces browser tab-hopping with a purpose-built reader: a device-themed dashboard (Popular hero, Continue Reading, favourites wall, collections sidebar, latest rail), dynamic grids that size to any display, and a library with favourites, collections, history, and offline downloads. The whole interface follows your system at runtime — colors derive from the OS palette (with a dimmed light mode), type from system fonts, and every grid paginates at the size your display actually fits.

## Highlights

- **Own-site UI** — the React reader (Dashboard, Discover, Browse, Gallery, Reader, Library, Downloads, Settings) runs natively in the platform webview; the login/account card sits at the top of Settings, and signed-out sessions are always blurred with clicks outside Settings routed to login.
- **System-derived theme** — palettes come from OS system colors (Canvas/CanvasText/AccentColor derivations, WinRT accent on Windows) and fonts from `system-ui`; system light/dark always, with light mode dimmed ~10% to spare your eyes. No hardcoded palette.
- **Downloads that persist** — manual per-page downloading first, the official nhentai bulk endpoint as automatic fallback, and a queue that survives restarts. Remove works on queued, active, failed, and cancelled jobs (cancelled is not failed).
- **Library & collections** — unified favourites (local + account, deduped), cover-tile collections (tile art from the first item), read-later lists, and history — all paginated at the dynamic grid cap and persisted in the on-device SQLite cache.
- **Filters & blacklist** — hard filters and account blacklist applied in the feed engine (hidden items never render), with ghost-autocomplete tag search in Browse and blacklist management in Settings.
- **Boss key & PIN lock** — instant boss screen (global shortcut) and an optional PIN lock on launch.

## Platforms & installers

Windows (NSIS setup + MSI), macOS (DMG), Linux (deb / AppImage / rpm), Android (APK / AAB), and iOS (unsigned ad-hoc IPA, resignable with AltStore/SideStore-class tools), for x64 and arm64 where supported. Releases are publish-first: notes publish with per-platform slots, then Taurifier bundle jobs attach assets as each platform finishes. Asset filenames are version-free (e.g. `nh-reader-windows-x64-setup.exe`, `nh-reader-ios.ipa`).

## Development

Prerequisites: Node LTS and npm; Rust is required for standalone Tauri builds (the Taurifier CLI checks/bootstraps a Rust toolchain and builds into `src-tauri/target/<channel>/`).

```bash
npm ci            # all dependencies
npm run typecheck # tsc --noEmit
npm run build     # Vite production frontend -> dist/
npm run tauri dev # Tauri dev shell (src-tauri)
```

Full app build token-free via the Taurifier release tarball (download `taurifier.tgz` from the [latest Taurifier GitHub Release](https://github.com/HELIX-Origin-Dev/Taurifier/releases/latest) first):

```bash
npm install -g ./taurifier.tgz
npm run build:app # falls back to the global install
                  # (or set TAURIFIER_CLI to any Taurifier lib/cli.js)
```

### Package a release build

- **Standalone Tauri:** `npx tauri build --bundles nsis,msi` (from the repo root; release packaging itself runs through the org lab's Test Matrix — see the developer docs).
- **Via Taurifier:** `npm run build:app` (`scripts/build-app.mjs`, forwards `-p <platform> -a <arch> --bundle-targets <list>`; runtime defaults are stamped into `src-tauri/taurifier-options.json` per build).

Layout: React renderer + `window.desktop` bridge in `src/renderer/` (`src/bridge/tauriBridge.ts` implements the contract from `src/shared/ipc.ts` over the Taurifier store and Rust commands in `src-tauri/src/store.rs`), shared types/filter engine in `src/shared/`, Tauri shell in `src-tauri/`, docs site in `portal/`.

Documentation: <https://nh-reader.helix-origin.club/> — source in `portal/_docs/` and `portal/_pages/`.

## Disclaimer

NH Reader is an independent third-party project and is **not associated with nhentai**. For app issues, use [GitHub Issues](https://github.com/HELIX-Origin-Dev/NH-Reader/issues).

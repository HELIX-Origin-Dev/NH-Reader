<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/branding/banners/readme-banner-1280x320-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset=".github/branding/banners/readme-banner-1280x320-light.png" />
    <img alt="NH Reader Banner" src=".github/branding/banners/readme-banner-1280x320-dark.png" width="100%" />
  </picture>
</p>

# NH Reader

<p>
  <a href="https://github.com/HELIX-Origin-Dev/nh-reader/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/HELIX-Origin-Dev/nh-reader/ci.yml?branch=main&amp;label=CI&amp;style=plastic&amp;labelColor=090b12" alt="CI" height="22" /></a>
  <a href="https://nh-reader.helix-origin.club/"><img src="https://img.shields.io/github/actions/workflow/status/HELIX-Origin-Dev/nh-reader/pages.yml?branch=main&amp;label=Docs&amp;style=plastic&amp;labelColor=090b12" alt="Docs" height="22" /></a>
  <a href="https://github.com/HELIX-Origin-Dev/nh-reader/releases"><img src="https://img.shields.io/github/v/release/HELIX-Origin-Dev/nh-reader?display_name=tag&amp;label=Release&amp;style=plastic&amp;labelColor=090b12&amp;color=f43f5e" alt="Release" height="22" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-38bdf8?style=plastic&amp;labelColor=090b12" alt="License: MIT" height="22" /></a>
</p>

A desktop doujin reader for nhentai.net — clean catalog browser,
hard-filtering, account sync, and an offline CBZ library, local-first
and quiet by design.

**Platforms:** Windows, macOS, and Linux (Electron + React + TypeScript).

- **Documentation:** [nh-reader.helix-origin.club](https://nh-reader.helix-origin.club/)
- **HELIX Origin Portal:** [www.helix-origin.club](https://www.helix-origin.club/)

## Features

- **Home surfaces** — Dashboard (resume reading, downloads, recent
  favourites, collections), Discover (popular rail + latest uploads,
  one-click Random), and Browse (paged, filter-shaped search with
  autocomplete) with feeds that backfill so filtering never leaves
  ragged grids.
- **Reader** — single/double/webtoon modes, fit controls, page
  preloading, HUD, and full-bleed reading. Downloads (CBZ or folder)
  run on worker threads with a live queue; downloaded galleries read
  back fully offline.
- **Library** — local favourites, account favourites, history with
  resume-at-page, collections (open/remove/move/export/import), and
  the downloads tab.
- **Filters & blacklist** — a three-state tag chip cycle
  (off → filter → block). The account blacklist is a separate,
  binary-toggle list; local filter blocks never sync. Global
  two-way sync is the only account-traffic path, and it is always
  user-initiated.
- **Privacy** — deny-all web permissions, navigation policy, optional
  PIN lock, boss key, AdShield blocking, opt-in `nhreader://` deep
  links, and production logging that stays silent unless you enable
  debug logging for a bug report.
- **Appearance** — brand-blended dark theme, light theme, or follow
  the OS; layout adapts fluidly across window sizes and high-DPI
  displays.

## Installation

**Windows:** Download `NH-Reader-setup.exe` and run it — a single portable
installer (no other files needed). Fresh installs walk through license,
destination, and shortcuts. If NH Reader is already installed, Setup
detects it and offers **Update**, **Repair**, or **Uninstall** (with an
optional remove-all-files-and-data toggle); your settings, library, and
downloads are preserved unless you check that toggle. Silent installs
are supported (`NH-Reader-setup.exe /S /DIR="D:\Apps\NH Reader"`).

**macOS:** Open the `.dmg` and drag NH Reader to Applications.
**Linux:** Install the `.deb`, or extract the portable tarball.

## Development

Requires Node.js 20+.

```
npm install
node scripts/dev/start.mjs   # dev loop (Vite renderer + Electron)
npm test                     # unit lane (other lanes via tests/run.mjs)
```

Builds and packaging are scripted under `scripts/build/`; the
unpacked app layout is produced per-OS (build on the target OS).
`npm run package` runs the full ordered pipeline — app build → app
package → Setup installer (Windows single-file exe; DMG on macOS,
`.deb`/tarball on Linux) — and `--sign` code-signs the Windows
installer with the org certificate. The version comes from the root
`VERSION` file throughout.

## License

MIT — see [LICENSE](LICENSE).

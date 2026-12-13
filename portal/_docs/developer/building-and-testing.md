---
title: "Building & Testing"
description: "All scripts follow the primary::secondary::trinary convention backed by scripts/ common.mjs:"
slug: "developer/building-and-testing"
category: "Developer"
weight: 8
---

## Modular npm Scripts

All scripts follow the `primary::secondary::trinary` convention backed by `scripts/_common.mjs`:

```bash
npm install
npm run check::type          # TypeScript check (renderer + Electron/shared)
npm run build::all           # Compile Electron + Vite renderer bundles
npm run test::unit           # Run Node unit test suite (CDN, Hard Filter, CBZ)
npm run dev::start           # Launch Vite (5174) + Electron in dev mode
npm run build::package::win  # Package Windows NSIS + Portable builds
npm run build::package::mac  # Package macOS DMG + ZIP builds
npm run build::package::linux # Package Linux AppImage + DEB builds
```

| Script | Purpose |
| --- | --- |
| `check::type` | TypeScript check across renderer + Electron/shared (`shared/`) |
| `build::all` | Compile Electron main and the Vite renderer bundles |
| `test::unit` | Node unit suite (CDN resolution, hard-filter engine, CBZ packing) |
| `dev::start` | Vite dev server (5174) + Electron in dev mode |
| `build::package::win` / `::mac` / `::linux` | Per-OS installers (NSIS + Portable / DMG + ZIP / AppImage + DEB) |

## CI & Release Workflows

```mermaid
flowchart LR
    Push["Push / PR"] --> CI["ci.yml (Node 24)<br/>check::type → build::all → test::unit"]
    CI -->|main only| Release["release.yml<br/>build + sign per-OS installers<br/>+ SHA256SUMS.txt"]
    Push -->|portal/** changes| Pages["pages.yml<br/>build portal/_site<br/>+ CNAME + /health"]
    Pages --> Deploy["Deploy to<br/>nh-reader.helix-origin.club"]
```

- **`.github/workflows/ci.yml`:** Runs `check::type`, `build::all`, and `test::unit` on Node 24.
- **`.github/workflows/release.yml`:** Builds & signs Windows (`.exe`), macOS (`.dmg`, `.zip`), and Linux (`.AppImage`, `.deb`) releases with `SHA256SUMS.txt`.
- **`.github/workflows/pages.yml`:** Builds this Obsidian portal site (`portal/`) with `portal/CNAME` and a generated `/health`, deployed to `nh-reader.helix-origin.club`.
- **`.github/workflows/cleanup-runs.yml`:** Prunes failed and cancelled Actions runs weekly or on demand.

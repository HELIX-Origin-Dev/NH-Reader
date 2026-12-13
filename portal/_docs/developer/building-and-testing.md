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

## CI & Release Workflows

- **`.github/workflows/ci.yml`:** Runs `check::type`, `build::all`, and `test::unit` on Node 24.
- **`.github/workflows/release.yml`:** Builds & signs Windows (`.exe`), macOS (`.dmg`, `.zip`), and Linux (`.AppImage`, `.deb`) releases with `SHA256SUMS.txt`.
- **`.github/workflows/pages.yml`:** Publishes this mdBook site with `docs/CNAME` and `docs/health` to `nh-reader.helix-origin.club`.
- **`.github/workflows/cleanup-runs.yml`:** Prunes failed and cancelled Actions runs weekly or on demand.

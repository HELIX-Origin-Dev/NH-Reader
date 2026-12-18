---
title: "Getting Started"
description: "Install NH Reader on Windows, update or repair an existing installation, and uninstall cleanly — your settings and library are preserved unless you choose otherwise."
slug: "user/getting-started"
category: "User"
weight: 1
---

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="/assets/img/readme-banner-1280x320-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="/assets/img/readme-banner-1280x320-light.png" />
    <img alt="NH Reader Banner" src="/assets/img/readme-banner-1280x320-dark.png" width="100%" />
  </picture>
</p>

## Requirements

- Windows 10 or later (64-bit)
- macOS and Linux builds are produced by the same pipeline (DMG / `.deb` + tarball) — see the repository releases for your platform
- **Android 8.0+ (API 26+):** standalone Capacitor APK (`nh-reader-android.apk`) with offline CBZ downloads and touch/swipe reader controls

## Install (Windows)

Download `NH-Reader-setup.exe` and run it. The setup wizard walks you through:

1. **Welcome** — what will be installed, and where.
2. **License** — read and accept the MIT License to continue.
3. **Destination** — choose the install folder (per-user default under `%LOCALAPPDATA%\Programs\NH Reader`), or click **Browse…**.
4. **Additional tasks** — optionally create a desktop shortcut.
5. **Ready → Install** — progress is shown while files are installed, then **Finish** (optionally launching NH Reader).

## Update, repair, or uninstall

If NH Reader is already installed, Setup detects the existing version and shows a **Maintenance** page instead of the license screen, with three choices:

- **Update existing installation** — installs the new version in place over the old one, keeping the same folder and uninstall entry.
- **Repair existing installation** — reinstalls the same version in place (useful if an install was interrupted).
- **Uninstall existing installation** — removes the app. Tick **“Also remove all NH Reader files and data”** only if you also want your settings, library, and downloads deleted; otherwise they are kept.

> [!NOTE]
> Update and repair never touch your settings, library, or downloads. Uninstall keeps them too unless the remove-all option above is checked — so reinstalling later picks your library back up.

You can also uninstall any time from **Settings → Apps → NH Reader** in Windows.

## Install (Android)

Download `nh-reader-android.apk` from GitHub Releases and sideload it on Android 8.0+. The standalone mobile app stores your API key and privacy PIN in AndroidKeyStore hardware-backed storage, handles Cloudflare checks in an isolated built-in browser view when needed, packs downloaded galleries directly into offline CBZ files, and adapts navigation to a 5-tab mobile dock with touch/swipe reader controls.

## Silent installs

For scripting and enterprise deployment, the installer supports silent mode:

```powershell
# Silent install to the default location
.\NH-Reader-setup.exe /S

# Silent install to a specific folder, with desktop shortcut
.\NH-Reader-setup.exe /S /DIR="D:\Apps\NH Reader" /TASKS=desktopicon
```

Common Inno-style flags (`/VERYSILENT`, `/DIR=`, `/TASKS=`) are accepted and translated. Exit code `0` means success.

## First steps in the app

1. Open **Settings** (bottom dock) to choose your appearance (dark/light/system), reader defaults, and privacy options.
2. Optionally sign in with your nhentai API key to sync favourites and blacklist — see the [User Guide](/user/guide/).
3. Browse **Discover**, open any gallery, and start reading. Downloaded galleries are available offline in **Library → Downloads**.

## Next steps

- [User Guide](/user/guide/) — filters, blacklist sync, reader modes, library, downloads, and privacy features.
- [Architecture](/developer/architecture/) — how the app is put together.

---
title: "Getting Started"
description: "Getting Started & Installation"
slug: "user/getting-started"
category: "User"
weight: 1
---

# Getting Started & Installation

NH Reader is a cross-platform nhentai reader built for [nhentai.net](https://nhentai.net/). It works without an account — browsing, reading, and downloading are available immediately — while your library, collections, history, and settings stay strictly on your own device. Signing in (Settings → Account, top of the page) is needed to view covers: signed-out sessions are always blurred as an age gate, and clicking outside Settings while signed out takes you straight to the login section. Signing in lifts the blur (the boss key still forces it instantly).

---

## System Requirements

| Platform | Minimum OS Version | Notes |
| --- | --- | --- |
| **Windows** | Windows 10 (64-bit) or Windows 11 | NSIS Setup or MSI installer, x64 and arm64 |
| **macOS** | macOS 15 Sequoia or newer | DMG installer, x64 and arm64 |
| **Linux** | Modern 64-bit distro (Ubuntu 22.04+, Fedora, Arch) | `.deb`, AppImage, or `.rpm` package, x64 and arm64 |
| **Android** | Android 8.0 (API 26)+ | APK or AAB from GitHub Releases |
| **iOS** | iOS 16+ | Unsigned ad-hoc IPA — resign with AltStore/SideStore-class tools before installing |

---

## Installing the App

Download the latest release package for your platform from the [GitHub Releases](https://github.com/HELIX-Origin-Dev/nh-reader/releases) page. Asset filenames are version-free:

### Windows

- **Setup Installer (Recommended)**: Run `nh-reader-windows-x64-setup.exe` or `nh-reader-windows-arm64-setup.exe`. It installs cleanly into your per-user local directory without requiring Administrator elevation and creates Start Menu and optional Desktop shortcuts.
- **MSI**: Run `nh-reader-windows-x64.msi` (or the arm64 equivalent) for standard MSI deployment.
- Updates install in place over the existing copy; your settings, library, and downloads are preserved (the app identifier is stable across releases).

### macOS

- **DMG**: Open `nh-reader-macos-x64.dmg` (or `nh-reader-macos-arm64.dmg`), then drag NH Reader into your Applications folder.

### Linux

- **Debian/Ubuntu**: Install `nh-reader-linux-x64.deb` with your package manager.
- **AppImage**: Run `nh-reader-linux-x64.AppImage` directly (make it executable first if needed).
- **Fedora/RHEL**: Install `nh-reader-linux-x64.rpm`.

### Android

- **APK**: Sideload `nh-reader-android.apk` (allow installs from your browser/file manager when prompted).
- **AAB**: For managed deployment via MDM/stores that accept bundles.

### iOS

- **IPA**: Download `nh-reader-ios.ipa`, then sign and install it with AltStore, SideStore, or a similar resigning tool using your own Apple ID. The package ships unsigned (ad-hoc style) and must be resigned before iOS will install it.

---

## Portable mode

Run the installer and choose the **Portable** option on the maintenance page (also offered on fresh installs), or place a `.portable` marker file next to the executable — the app then keeps all data (settings, library, downloads index, caches) inside that folder instead of your user profile folders.

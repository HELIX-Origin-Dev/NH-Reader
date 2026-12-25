---
title: "NH Reader Documentation"
description: "Comprehensive user and developer documentation for NH Reader — cross-platform nhentai reader with library, collections, offline downloads, and account sync."
permalink: /
layout: docs
book: docs
modal: false
hero:
  eyebrow: HELIX Origin • Documentation
  title: "NH Reader"
  lead: "NH Reader is an open-source, cross-platform nhentai reader with a device-themed dashboard, dynamic grids, persistent offline downloads, and full account sync — following your system's colors, type, and light/dark mode automatically."
actions:
    - label: "Getting Started & Installation"
      url: /user/getting-started/
      style: primary
    - label: GitHub Repository
      url: https://github.com/HELIX-Origin-Dev/NH-Reader
---

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="/assets/img/readme-banner-1280x320-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="/assets/img/readme-banner-1280x320-light.png" />
    <img alt="NH Reader Banner" src="/assets/img/readme-banner-1280x320-dark.png" width="100%" />
  </picture>
</p>

**NH Reader** is an open-source, cross-platform nhentai reader built for [nhentai.net](https://nhentai.net/). It replaces browser tab-hopping with a purpose-designed reader: a cycling Popular hero dashboard, dynamic grids that fill complete rows at any resolution, cover-tile collections, and a download manager that persists across restarts — all themed entirely from your operating system's own colors and type, with a dimmed light mode that spares your eyes.

> **Live Documentation**: [https://nh-reader.helix-origin.club/](https://nh-reader.helix-origin.club/)  
> **Source Repository**: [HELIX-Origin-Dev/NH-Reader](https://github.com/HELIX-Origin-Dev/NH-Reader)

---

## Highlights

- **System-derived theme**: palettes come from OS system colors (Canvas/CanvasText/AccentColor derivations, WinRT accent on Windows) and fonts from `system-ui`; system light/dark always, light mode dimmed ~10%.
- **Purpose-built dashboard**: Popular hero carousel, stats row, Continue Reading, favourites wall beside stacked Downloads/Collections, Read Later strip, and Latest rail — dynamically sized, never generic tiles.
- **Combined downloads**: manual per-page streaming first, nhentai's official bulk endpoint as automatic fallback, persistent queue with Remove on every non-completed state.
- **Library & collections**: unified local+account favourites, cover-tile collections (first-item art), history with resume, and offline CBZ reading — all paginated at the dynamic grid cap.
- **Filters that hide**: hard filters and account blacklist run in the feed engine, so filtered items never render; ghost-autocomplete tag search everywhere.
- **Everywhere**: Windows, macOS, Linux, Android, and iOS (unsigned ad-hoc IPA for resigning tools).

---

## High-Level Architecture

```mermaid
flowchart LR
    UI["React 19 + Modular SCSS UI"] -->|"window.desktop API"| Bridge{"Tauri Bridge (Tauri v2)"}
    Bridge -->|"Desktop + Mobile (Win / macOS / Linux / Android / iOS)"| Rust["Rust Shell + SQLite Store (native webviews)"]
    Rust --> Shared["Shared Core (types, filter engine, tag catalogue)"]
    Rust --> Adblock["Bundled Adblock (EasyList + EasyPrivacy + HELIX rules)"]
    Bridge --> NH["nhentai API v2 + CDN Mirrors"]
```

---

## Supported Platforms

| Platform | Package Formats | Key Capabilities |
| --- | --- | --- |
| **Windows** | NSIS Setup + MSI installers (x64 & arm64) | Native webview reader, downloads queue, boss key, system tray |
| **macOS** | DMG (x64 & arm64) | Native webview reader, ad-hoc signed builds |
| **Linux** | `.deb`, `.AppImage`, `.rpm` (x64 & arm64) | Native webview reader, XDG directories |
| **Android** | APK + AAB | Mobile reader and library |
| **iOS** | Unsigned ad-hoc IPA | Resign with AltStore/SideStore-class tools, then install |

---

## Screenshots

<img alt="NH Reader dashboard, signed out" src="/assets/img/screenshots/dashboard.png" width="100%" />

<details>
<summary>More screenshots (adult content — click to expand)</summary>

<img alt="NH Reader discover grid, signed out" src="/assets/img/screenshots/discover.jpg" width="100%" loading="lazy" />

<img alt="NH Reader dashboard hero, signed in" src="/assets/img/screenshots/dashboard-hero.jpg" width="100%" loading="lazy" />

</details>

---

## Documentation Map

### User Guide

- **[Getting Started & Installation](/user/getting-started/)** — Installing on every platform, portable mode, and the sign-in age gate.
- **[Browsing & Filters](/user/browsing-and-filters/)** — Discover, Newest, Search & Browse, ghost-autocomplete tags, hard filters, and blacklist.
- **[Library & Collections](/user/library-and-collections/)** — Unified favourites, Downloaded, History, and cover-tile collections.
- **[Downloads & Offline Reading](/user/downloads-and-offline/)** — The combined manual + bulk download manager, queue persistence, and offline CBZ reading.
- **[Privacy & Security](/user/privacy-and-security/)** — Age/login gate, boss key, PIN lock, adblocking, and where your data lives.
- **[Troubleshooting & FAQ](/user/troubleshooting/)** — Blurred covers, stalled downloads, missing items, and iOS signing.

### Developer Guide

- **[System Architecture](/developer/architecture/)** — Module boundaries, repository layout, state/persistence model, and data transport.
- **[Local Setup & Modular Scripts](/developer/setup-and-scripts/)** — Prerequisites and the `dev`/`build`/`tauri` commands.
- **[Bridge & API](/developer/bridge-and-api/)** — The `window.desktop` contract, nhentai API behavior notes, and download engine internals.
- **[UI Architecture & Theming](/developer/ui-and-theming/)** — System-derived palette, global padding tokens, dynamic grids, pagination, and layout standards.
- **[Cross-OS Security, Signing & Release CI](/developer/security-and-ci-release/)** — Capability scoping, ad-hoc signing (macOS/iOS), and the publish-first release workflows.

---

## Community & Disclaimer

> **Non-Affiliation Notice:** **NH Reader** is an independent third-party project and is **not associated with nhentai**. For NH Reader issues, please use [GitHub Issues](https://github.com/HELIX-Origin-Dev/NH-Reader/issues/new/choose).

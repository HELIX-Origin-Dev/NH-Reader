---
title: "NH Reader Documentation"
description: "User and developer documentation for NH Reader — clean desktop doujin reader, hard-filtering catalog browser, account sync, and offline CBZ library for nhentai.net."
permalink: /
layout: docs
book: docs
modal: false
hero:
  eyebrow: HELIX Origin • Documentation
  title: "NH Reader"
  lead: "NH Reader is a clean desktop doujin reader built by HELIX Origin — hard-filtering catalog browser, account sync, and offline CBZ library for nhentai.net, on Windows, macOS, and Linux."
  actions:
    - label: "Getting Started"
      url: /user/getting-started/
      style: primary
    - label: GitHub Repository
      url: https://github.com/HELIX-Origin-Dev/nh-reader
---

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="/assets/img/readme-banner-1280x320-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="/assets/img/readme-banner-1280x320-light.png" />
    <img alt="NH Reader Banner" src="/assets/img/readme-banner-1280x320-dark.png" width="100%" />
  </picture>
</p>

**NH Reader** is a desktop reader built by **HELIX Origin** for browsing nhentai.net with true hard filters, syncing favourites and blacklist with your account, and reading offline from your own CBZ library.

```mermaid
flowchart LR
    Catalog["nhentai.net catalog<br/>(CDN mirror failover)"] --> Filters["Hard filters + account blacklist<br/>(client-side, every grid)"]
    Filters --> Browse["Discover / Browse / Search"]
    Browse --> Gallery["Gallery detail<br/>favourites, collections, downloads"]
    Gallery --> Reader["Reader<br/>single / double / webtoon, RTL"]
    Reader --> Library["Library<br/>history, collections, offline CBZ"]
    Account["nhentai account<br/>(API-key sign-in)"] <-->|global two-way sync| Filters
    Account <-->|favourites union-merge| Library
```

> [!TIP]
> Filters are enforced twice: the search query is shaped server-side, and every returned gallery is then hard-checked client-side — nothing matching your block rules, account blacklist, language, page bounds, or muted keywords ever reaches a grid.

## Core Capabilities

| Feature | Description |
| --- | --- |
| **Hard Filtering** | Server-shaped queries plus client-side enforcement across Browse/Discover/Search; tag chips cycle filter → block → off, and account-blacklisted tags are greyed out until removed. |
| **Account Sync** | API-key sign-in with global two-way sync: blacklist diffs both ways, favourites union-merged without propagating removals. Local filter blocks never sync. |
| **Reader** | Single-page, double-page spread, and vertical webtoon modes; RTL, fit modes, keyboard control, page preload, and offline CBZ streaming without extraction. |
| **Library & Downloads** | Local + account favourites, reading history with resume-at-page, custom collections, and a managed download queue (CBZ archive or folder) with retry/backoff. |
| **Privacy** | AdShield request blocking, SFW cover blur, boss key, and an optional launch PIN lock. |
| **Cross-Platform** | Windows, macOS, and Linux from one codebase, with per-OS platform adapters and dark/light/system appearance. |

## Status

See the repository `CHANGELOG.md` for release history and `ROADMAP.md` for the plan and design record.

## Where to Start

- **New users:** Start with [Getting Started](/user/getting-started/) and the [User Guide](/user/guide/).
- **Contributors:** See [Architecture](/developer/architecture/) and [Build & Packaging](/developer/build-and-packaging/).

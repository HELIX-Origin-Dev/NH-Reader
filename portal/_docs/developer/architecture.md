---
title: "Architecture"
description: "How NH Reader is put together: Electron main services behind typed IPC contracts, shared filter/sync domain logic, the React renderer, and per-OS platform adapters."
slug: "developer/architecture"
category: "Developer"
weight: 1
---

## Overview

NH Reader follows the standard HELIX desktop shape: an Electron **main process** owning all privileged work, a React **renderer** owning presentation, and **shared** pure domain logic both sides can test without Electron.

```mermaid
flowchart LR
    UI["Renderer<br/>React + hash router"] -->|typed IPC contracts| IPC["Main: ipcHandlers"]
    IPC --> Svc["Main services<br/>API · downloads · store · auth · AdShield"]
    Svc --> Shared["Shared domain<br/>filterEngine · sync · contracts"]
    Svc --> Workers["Worker threads<br/>CBZ pack/unpack streams"]
    Svc --> Local["nh-local:// protocol<br/>offline CBZ page streaming"]
    Plat["Platform adapters<br/>windows · macos · linux"] --> Svc
    Plat --> UI
```

## Main process (`src/main/`)

- **Services** (`services/`): nhentai API client (CDN mirror failover, 429 backoff, two-tier in-memory/disk cache with in-flight dedupe), download service (concurrency, throttle, retry/backoff, mirror fallthrough), local store (favourites, history, collections, download records, settings), auth/sync, AdShield session blocking, CBZ reader/writer, comic archive adapters (CBR/CB7 via system archivers), boss key, deep links, logging.
- **IPC** (`ipcHandlers.ts`): every contract channel is registered; a contract-completeness test fails the suite if a channel is ever left unregistered. CPU-heavy work (CBZ packing) runs on worker threads, never the UI/main thread.
- **Platform adapters** (`platform/{windows,macos,linux}.ts`): all OS-specific behavior (data/log/cache dirs, window chrome, deep-link registration, boss key) lives behind `getPlatform()` — nothing else in the app branches on `process.platform`.
- **Hardening:** deny-all permission handlers, navigation policy, AdShield-aware external opening, crash/load diagnostics, and opt-in per-mode logging (`electron-log`, production silent by default).

## Shared domain (`src/shared/`)

Pure, Electron-free logic: the **filter engine** (blacklist vs local filter-block split, effective-blacklist computation, sync-diff computation), **account sync** merge rules (blacklist diffs/exemptions both ways, favourites union-merge without removal propagation), feed paging/backfill, search-query building, deep-link parsing, i18n (12 locales, typed keys, RTL for `ar`/`he`), and the IPC contract schemas (zod) shared with the preload bridge.

## Renderer (`src/renderer/`)

Hash-routed pages (`#/dashboard`, `#/discover`, `#/browse/…`, `#/gallery/<id>`, `#/read/<id>/<page>`, `#/library`, `#/settings`) with per-route scroll restoration. The shell is a top bar plus icon-only bottom dock; Filters, Blacklist, and the Download Queue are Settings-managed child windows. Styling is CSS custom-property tokens (`styles/_tokens.scss`) with persisted dark/light/system preference and fluid rem-based layout for DPI scaling. Icons are Lucide SVGs; covers load through a CDN-failover image component.

## Security invariants

- Credentials use OS-native secure storage (`safeStorage`) — never plaintext config.
- Test secrets for authenticated lanes live only in local env files, never in hosted CI secrets.
- The installer never touches user data on install/update/repair; uninstall deletes data only on explicit confirmation.

## Related

- [Build & Packaging](/developer/build-and-packaging/) — pipeline order, packager, Setup shell + NSIS engine, signing, and test lanes.

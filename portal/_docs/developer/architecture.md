---
title: "Architecture"
description: "System Architecture"
slug: "developer/architecture"
category: "Developer"
weight: 7
---

# System Architecture

NH Reader is a Taurifier (Tauri v2) app: a React renderer runs in the platform's native webview (stock platform user agent — no spoofing, no hidden browser, no CDP) and talks to a Rust shell through one typed bridge. The renderer owns the entire UI; the shell owns OS integration (window, the SQLite store worker, system accent/color reads, boss-key shortcut). Shared TypeScript (`src/shared/`) holds the domain types, the `window.desktop` contract, the filter engine, and the bundled tag catalogue.

---

## Repository Layout

```text
nh-reader/
├── src/
│   ├── shared/                    # Isomorphic TypeScript (renderer + bridge contract)
│   │   ├── types.ts               # Canonical domain types
│   │   ├── ipc.ts                 # `window.desktop` (DesktopBridge) contract types
│   │   ├── filterEngine.ts        # Hard filters, blacklist, feed shaping
│   │   └── tagCatalogue.ts        # Bundled complete tag catalogue snapshot
│   ├── bridge/
│   │   └── tauriBridge.ts         # window.desktop implementation over Tauri plugins + store commands
│   ├── renderer/                  # React 19 + Modular SCSS (Vite → dist/)
│   │   ├── App.tsx                # Shell: dock, bottom bar (back/pagination slots), routing, lock screen, age gate
│   │   ├── app/                   # Routing, grid sizing hook, scroll memory, account sync
│   │   ├── components/            # GalleryCard, MirrorImage, CoverImage, BackButton, PinLock, BossScreen
│   │   ├── pages/                 # Dashboard, Discover, Browse, Gallery, Reader, Library, Downloads, Queue, Settings
│   │   └── styles/                # _tokens.scss (system palette/spacing/button tokens) + global.scss (.pad utility)
│   └── assets/                    # In-app icon source (src-tauri/icons/source.png is the bundle master)
├── src-tauri/                     # Rust shell (Taurifier template core)
│   ├── src/
│   │   ├── lib.rs                 # Builder setup: store worker, adblock init, tray, shortcuts
│   │   ├── window.rs              # Main window construction (incl. --background launch)
│   │   ├── store.rs               # SQLite cache/secure-store commands + fs_allow_dir + system accent/colors
│   │   ├── platform/              # cfg-gated per-OS modules (windows/macos/linux)
│   │   └── adblock.rs             # Bundled adblock engine init (background thread)
│   ├── capabilities/              # Scoped IPC permissions (local frontend only)
│   ├── icons/source.png           # Official site icon master for `tauri icon`
│   └── Tauri.<platform>.toml      # Per-platform bundle config fragments
├── portal/                        # Docs site (Obsidian theme)
└── scripts/                       # build-app.mjs (Taurifier build), android/patch-manifest.mjs
```

---

## State & persistence model

Authoritative state lives in memory in the renderer (settings, library, jobs, API cache) and persists to the on-device SQLite store through serialized commands executed on a dedicated Rust worker thread — the UI thread never blocks on disk. Downloads are chunked async streams with progress events; the download queue is snapshotted to `nh.download-queue.v1` and restored/requeued on launch. Nothing is ever auto-deleted from the cache: entries persist until replaced, explicitly removed by the user, or invalidated via Settings → Privacy → Refresh cache.

## Data transport

All nhentai traffic goes through the Tauri http plugin from the bridge: the official API v2 surface (feed, detail, favorites, blacklist, auth) plus CDN image mirrors with failover (`MirrorImage`). The native webview presents the stock platform user agent, which is what nhentai's Cloudflare/trust checks expect.

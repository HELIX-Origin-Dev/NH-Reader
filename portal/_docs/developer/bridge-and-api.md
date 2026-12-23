---
title: "Bridge & API"
description: "The window.desktop bridge and nhentai API surface"
slug: "developer/bridge-and-api"
category: "Developer"
weight: 9
---

# Bridge & API

## The bridge contract

`src/shared/ipc.ts` defines `window.desktop` (`DesktopBridge`); `src/bridge/tauriBridge.ts` implements it over Tauri template commands/plugins:

- **Store** — cache/secure values through the Rust SQLite commands (`src-tauri/src/store.rs`), including settings (with filter profiles and age-gate DOB), library, and the auth vault (failed logins never clobber stored credentials; remember-login is opt-in).
- **HTTP** — nhentai API client via plugin-http: request dedupe, TTL caching with account-scoped keys, stale-while-revalidate, and exact-disjoint feed slicing (`getFeedPage`).
- **Downloads** — combined manager: manual parallel per-page streaming first, official bulk endpoint (`POST /galleries/{id}/download?format=zip|cbz`, auth via API key or user token) as automatic fallback; progress events; persistent queue snapshots.
- **Files/dialogs/shortcuts** — plugin-fs scoped to allowed dirs (`fs_allow_dir`), plugin-dialog pickers, global-shortcut boss key, opener for external help links.
- **System reads** — `system_accent` (WinRT `UISettings` AccentDark1/AccentLight1 on Windows with ABGR registry fallback; macOS `AppleAccentColor` index map; libadwaita accent hexes on Linux) and `system_colors` (UISettings Background/Foreground), re-read on theme flip/focus and applied inline over the CSS system-keyword palette.

Capabilities are scoped in `src-tauri/capabilities/default.json` to the local frontend only: nhentai HTTP, HOME/APPDATA filesystem roots, window/global-shortcut/opener. Remote content receives no IPC capabilities.

## Nhentai API notes (verified live)

- `GET /galleries/random` returns only `{"id": <number>}` — fetch that gallery's detail directly.
- Favourites paginate at a fixed upstream page size; the bridge appends account pages behind the local page model.
- The bulk download endpoint returns `{url, expires_at}` (short-lived) for `format=zip|cbz|torrent`.
- Covers resolve through the CDN mirror pool (`src/shared/cdn`): an empty relative path must fall back to the resolved `thumbnailUrl`, never blank the image.

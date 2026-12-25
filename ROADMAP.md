# 🗺️ NH Reader — Project Roadmap

Cross-platform native manga/gallery reader built on Tauri v2 (Rust backend + native platform webviews) and React + TypeScript.

## 📊 Status At A Glance

| Area | Current State | Notes |
| --- | --- | --- |
| Release Status | `v0.9.0` shipped / `v0.9.1-rc.2` building | Hourly staggered `pre-release.yml` (`:17`) + `release.yml` (`:47`) |
| Engine & Persistence | ✅ Live | Tauri v2 + in-memory state + dedicated Rust SQLite worker (`src-tauri/src/store.rs`) |
| Downloads | ✅ Live | Manual per-page first with official bulk fallback and persistent queue |
| Theme & UI | ✅ Live | Cross-OS device theme (incl. multi-DE Linux), purpose-built Dashboard, login-first Settings masonry |
| Auth | ✅ Live | API Key only with mandatory DOB verification |
| CI & Platforms | ✅ Live | Windows, Linux, macOS (`x64`/`arm64`), Android (APK/AAB), and iOS (IPA) |

## 🧱 Application Architecture

```mermaid
flowchart LR
  UI["React UI (Dashboard / Discover / Reader / Library)"] --> Bridge["tauriBridge.ts"]
  Bridge --> Store["SQLite Store (Rust Worker Thread)"]
  Bridge --> API["API v2 + CDN Mirrors"]
  Bridge --> DL["Download Manager (Manual to Bulk Fallback)"]
  Store --> Disk["On-Device SQLite Cache"]
```

## ✅ Current State

- **Reader, Downloads & Persistence:**
  - Owner-verified reader navigation (click zones, keyboard, swipe, gamepad), fullscreen hover-edge pagination, webtoon scrolling, and dynamic display-capped grids with bottom-bar pagination.
  - Combined download manager trying manual per-page fetch first with official bulk fallback, persistent queue (`nh.download-queue.v1`), and clean cancel vs. failure semantics.
  - In-memory authoritative state hydrated from an on-device SQLite cache on a dedicated Rust worker thread (never stalling startup or UI interactions).
- **Theme, Layout & Branding:**
  - System-derived palette and accent colors across Windows, macOS, multi-DE Linux, Android, and iOS with dimmed light mode and native OS window decorations.
  - Purpose-built Dashboard, unified bottom bar (back left, dock centered, pagination right), gapless login-first Settings masonry, and holiday icon sets.
- **Release & Quality Gates:**
  - `v0.9.0` shipped with tracking issue `#14` resolved and closed; `v0.9.1-rc.2` currently building across all 5 platforms.
  - Updated hourly staggered `pre-release.yml` (`:17`) + `release.yml` (`:47`) workflows with bounded `SHA256SUMS.txt` upload retry loops.

## 🚫 Deliberately Absent

- **Comments Section:** Removed by design; ratings and favourites remain.
- **Custom Desktop Titlebar:** Native OS decorations own window title and controls.
- **Named Theme Pickers:** Always follows system light/dark mode and OS accent.
- **Hidden-Browser / CDP Extraction:** Native webviews only.
- **Duplicate Back Buttons:** Single canonical back control in the bottom bar.

## 🚀 Planned Milestones & Features

| Milestone | Status | Scope |
| --- | --- | --- |
| `v0.9.1` Promotion | In Flight | Promote `v0.9.1-rc.2` to stable once all platform assets verify and attach |
| Linux x64 `.rpm` Check | Watching | Verify `v0.9.1-rc.2` RPM output and ensure backfill attaches cleanly |
| Real-Device Mobile Testing | Pending | Hardware verification for Android APK/AAB and iOS IPA builds |
| Follows & Notifications | Planned | Follow authors/tags with SQLite notifications store and Dashboard bell popout |

- **Current Release Verification:**
  - Complete `v0.9.1-rc.2` builds across Windows, Linux (including `x64` `.rpm`), macOS, Android, and iOS and promote to stable `v0.9.1`.
  - Test Android and iOS builds directly on physical devices once local SDK/device testing is scheduled.
- **Upcoming Features:**
  - Add Follows for authors and tags backed by a chunked background Rust checker, an in-app bell popout recording all followed/app-update events, and a Settings toggle gating desktop notifications while keeping Dashboard feeds general.

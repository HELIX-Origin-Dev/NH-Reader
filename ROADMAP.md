# 🗺️ NH Reader — Repo Roadmap

Current-state milestones for this repository.

## 📊 Current State (`0.9.0` shipped)

| Area | State |
| --- | --- |
| **Engine** | ✅ Taurifier (Tauri v2 native webviews, stock UA); bridge in `src/bridge/tauriBridge.ts` over template plugins + SQLite store commands (`src-tauri/src/store.rs`) |
| **Persistence** | ✅ In-memory state + on-device SQLite cache (Rust worker thread); settings/library/history/auth vault; queue snapshots (`nh.download-queue.v1`) |
| **Downloads** | ✅ Combined manager: manual per-page first, official bulk endpoint fallback; persistent queue; cancelled ≠ failed |
| **Theme** | ✅ Fully system-derived palette/type (system anchors + `color-mix`, WinRT accent on Windows); dimmed light mode; native decorations |
| **Layout** | ✅ Purpose-built dashboard; bottom bar (back left / dock centered / pagination right); Settings login-first masonry |
| **Grids** | ✅ Dynamic sizing everywhere (shared hook, display-capped); pagination wherever content exceeds one page; Discover single-page by design |
| **Release** | ✅ `0.9.0` shipped via publish-first workflows (packaging via a single lab Test Matrix call — one runner per platform, only missing arches built/attached, warnings as errors); assets 14/15 attached (Linux x64 `.rpm` pending scan backfill — builder produced no RPM on the current runner image; notes carry its manual-build row); hourly release-scan backfills missing arches |
| **CI** | ✅ Lab `tauri` gate profile via `.github/workflows/ci.yml` (install, audit, typecheck, frontend build) |

```mermaid
flowchart LR
    UI["React UI<br/>Dashboard · Discover · Reader · Library"] --> Bridge["window.desktop bridge<br/>tauriBridge.ts"]
    Bridge --> Store["SQLite store<br/>(Rust worker)"]
    Bridge --> API["nhentai API v2<br/>+ CDN mirrors"]
    Bridge --> DL["Download manager<br/>manual → bulk fallback"]
    Store --> Disk["On-device<br/>SQLite cache"]
```

## 🚫 Deliberately Absent

- **Comments section** — no reader value (removed by design; ratings/favourites remain).
- **Custom titlebar (desktop)** — native OS decorations own title/controls.
- **Theme picker** — system light/dark always; no invented named themes.
- **Hidden-browser/CDP extraction** — retired approach; native webviews only.
- **Duplicate back buttons** — one canonical back affordance (bottom bar); per-page headers carry no redundant back controls.

## 📋 Next

- [x] **Final UI verification** (owner-tested): reader nav (click zones/keyboard/swipe/gamepad), fullscreen hover-edge pagination, webtoon scrolling, collections alignment/globals, light-mode dim level
- [x] **Downloads live test**: manual speed, bulk fallback, queue persistence across restart, Remove semantics
- [x] **Branding kit**: generated from `src-tauri/icons/source.png`, verified, portal/social drop-ins copied
- [x] **Lab audit** PASS; `npm run format:md` clean
- [x] **Android compile proof**: lab Android leg green for `0.9.0` (APK+AAB shipped); local Android-target check still deferred (target not installed locally; C: below the 25 GB floor), real-device verification pending
- [x] **Android Gradle warning fixes** prototyped here (Java/Kotlin 17 alignment + sanctioned AGP suppressions in `scripts/android/patch-manifest.mjs`) — carry to the other apps with their updates; installer is stock NSIS scheme (system-derived palette dropped — fought MUI theming)
- [x] **Login**: API Key only (Username+Password dropped — the custom frontend likely won't allow credential login; no child-window Turnstile flow); DOB mandatory
- [x] **Release `0.9.0`** shipped (tag at the lab-validated tree; assets attached by lab builds + attach jobs)
- [ ] **Linux x64 `.rpm` backfill**: the builder produced no RPM for x64 on the current runner image (deb/AppImage fine, exit 0); hourly scan keeps re-detecting linux x64 as missing — diagnose from the lab Linux build logs (OUT listing + rpmbuild diagnostics added) and let the scan attach it; until then the notes table carries its manual-build row
- [x] **Release notes format**: single template (no duplicated title H1, real one-line summary derived from the changelog, one conditional `## 📦 Assets` table with per-format manual-build rows for skipped/failed assets); `0.9.0` notes updated directly, workflows render it for future releases
- [x] **Tracking issue #14** resolved and closed with verification evidence (icons, dynamic grids superseding fixed 4×8, Downloads/Library/sync, installer maintenance flow)
- [ ] **Follows + notifications**: follow buttons for authors/tags; notifications store (SQLite) + in-app bell button on the dashboard opening a popout panel (unread state, recent events); Settings toggle (off unless enabled) gates desktop notifications; a background checker (Rust, chunked — never blocking startup/interaction) raises notifications only for followed authors/tags (e.g. new galleries) plus app updates (GitHub release-check state file written by the Windows daily task; shown in-app in the bell and desktop-gated by the same toggle via an enabled-marker the daily task reads). Desktop delivery via the notification plugin while the app runs; in-app bell records everything regardless of the toggle. Dashboard feeds stay general/unfiltered — follow-based events surface only through the bell popout, never merged into dashboard feeds

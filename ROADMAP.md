# 🗺️ NH Reader — Repo Roadmap

Current-state milestones for this repository.

## 📊 Current State (Taurifier rebuild, `0.9.0`)

| Area | State |
| --- | --- |
| **Engine** | ✅ Taurifier (Tauri v2 native webviews, stock UA); bridge in `src/bridge/tauriBridge.ts` over template plugins + SQLite store commands (`src-tauri/src/store.rs`) |
| **Persistence** | ✅ In-memory state + on-device SQLite cache (Rust worker thread); settings/library/history/auth vault; queue snapshots (`nh.download-queue.v1`) |
| **Downloads** | ✅ Combined manager: manual per-page first, official bulk endpoint fallback; persistent queue; cancelled ≠ failed |
| **Theme** | ✅ Fully system-derived palette/type (system anchors + `color-mix`, WinRT accent on Windows); dimmed light mode; native decorations |
| **Layout** | ✅ Purpose-built dashboard; bottom bar (back left / dock centered / pagination right); Settings login-first masonry |
| **Grids** | ✅ Dynamic sizing everywhere (shared hook, display-capped); pagination wherever content exceeds one page; Discover single-page by design |
| **Release** | ✅ Publish-first workflows; packaging via a single lab Test Matrix call (one runner per platform, only missing arches built/attached, warnings as errors), hourly release-scan backfills missing arches; `0.9.0` following shipped `v0.8.0` |
| **CI** | 🔄 Lab `tauri` gate profile via `.github/workflows/ci.yml` |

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

- [ ] **Final UI verification** (owner-tested): reader nav (click zones/keyboard/swipe/gamepad), fullscreen hover-edge pagination, webtoon scrolling, collections alignment/globals, light-mode dim level
- [ ] **Downloads live test**: manual speed, bulk fallback, queue persistence across restart, Remove semantics
- [x] **Branding kit**: generated from `src-tauri/icons/source.png`, verified, portal/social drop-ins copied
- [x] **Lab audit** PASS; `npm run format:md` clean
- [ ] **Android-target cargo check** (`-j 1`) — deferred to the CI Android leg (target not installed locally; C: below the 25 GB floor)
- [ ] **Android Gradle warning fixes** (prototype in NH, carry verified fixes to the other apps); installer is stock NSIS scheme (system-derived palette dropped — fought MUI theming)
- [ ] **Login completion**: API Key only (Username+Password dropped — the custom frontend likely won't allow credential login; no child-window Turnstile flow); DOB mandatory
- [ ] **Release `0.9.0`**: commit/push only with explicit authorization; tag only after local validation

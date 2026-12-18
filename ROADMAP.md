# ROADMAP — nh-reader

> Written 2026-12-14 alongside `HANDOFF.md`. Read that first — it has the
> current state, decisions and gotchas. This is the plan forward.
>
> Rule for this roadmap: **a phase is not "done" until its verification step
> passes.** Every phase below names one.

---

## Where things are

| Phase | Status |
|---|---|
| 1 — Foundation (tooling, config, shared domain) | ✅ complete & verified |
| 2 — Main-process services | 🟡 complete except transfer acceleration |
| 3 — Renderer | ✅ complete & verified (incl. tag-chip polish, audit-fix revival: gallery/library completion, queue drawer, child windows) |
| 4 — Asset generation (`@imagemagick/magick-wasm`) | 🟡 branding kit wired into the app (full icon tree in `build/icons/`, exe/bundle/window/topbar icons); installer sidebar/header art pending Phase 6 |
| 5 — Verification | No in-repo test suite (removed); verification is typecheck + lint + clean build via `scripts/check/` |
| 6 — Packaging + installer (custom Setup shell + NSIS engine) | ✅ Windows publisher-subfolder Start Menu (`0.7.0`); **Option 1 split extraction + Welcome prep progress + Electron-runtime cache complete locally** |
| 7 — Docs alignment & portal | ✅ portal docs & branding synced; **portal table wrapping/sizing fix complete locally** |
| 8 — Standalone Android app (Capacitor) | ✅ complete & verified (foundation, Keystore storage, mobile UI, native CBZ/offline downloads, Cloudflare WebView, APK release job) |
| 9 — Standalone iOS app (Capacitor + AltStore / IPA managers) | 📋 planned for a future release (unsigned/re-signable `.ipa` compatible with AltStore, SideStore, and non-jailbreak App Store IPA managers; optional signing gated behind org secrets) |
| Maintenance & CI / Portal Queue | ✅ completed locally (cursor backfill + 4×7 grid cap · split installer + Welcome prep · portal table wrapping · failure-issue error logs + bounded autofix PR) |

---

## Phase 2 — Main-process services (next)

Remaining services, in dependency order:

- [x] **CBZ reader/writer** (`cbzReader.ts`, `cbzWriter.ts`, `workers/cbzWorker.ts`)
      Custom streaming ZIP for the offline library: read only the ZIP central
      directory (never the whole archive), stream single entries **without
      extracting to disk**, and serve pages over the `nh-local://cbz/…`
      protocol. Packing is CPU-bound and belongs on a worker thread.
      *Do not replace this with a system archiver — see `HANDOFF.md` §3.5.*
- [x] **Non-ZIP comic formats (CBR / CB7)** — three tiers, best available wins
      (`HANDOFF.md` §3.5): (1) an **installed** archive manager — probe known
      install locations and `PATH` for archiver CLIs, do **not** read file-type
      associations (Windows 11 protects those behind a machine-bound hash and a
      kernel driver), rank by capability and use the best; (2) **bundled**
      `7z.dll` + codec/format DLLs — `7za.exe` alone is insufficient because it
      has no plugin support and **CBR is RAR**; (3) the **OS built-in** handler
      as the floor. One adapter per tool behind a common request shape, explicit
      format→tool coverage matrix, silent flags. This is an *additional* path
      alongside the custom ZIP one, not a replacement for it.
- [x] **Download service** (`downloadService.ts`)
      Queue with concurrency limit, throttle, retry/backoff, mirror fallthrough
      on failure, progress events. Largest single service.
- [x] **Local store** (`store.ts`)
      Library state: local favourites, reading history, custom collections,
      download records.
- [x] **AdShield** (`adblocker.ts`)
      Request interception on the session; stats and toggle.
- [x] **Wire all IPC handlers** in `ipcHandlers.ts`.
      Every contract channel is registered (app, window, settings, library,
      api, auth, downloads, adshield).
- [ ] **Transfer acceleration** for downloads and streaming. Earlier attempts
      were slow even on fast hosts. One shared layer: segmented parallel
      fetch over HTTP Range requests for large files, mirror-aware routing
      with fastest-mirror probing (the CDN config lists several image
      servers), keep-alive + pipelining, adaptive concurrency. Must serve
      page downloads, CBZ export, *and* the reader's streaming paths.
      Provider-side acceleration (S3-TA style) is not available here — the
      gains are client-side saturation and stall elimination. Benchmark
      before/after on the test VM and on Windows.

**Verify:** `node scripts/check/typecheck.mjs` clean ·
`node scripts/check/lint.mjs` clean · `npm run build` clean · the app
starts and the Library/Settings panels show real data rather than
placeholders.

### Notes for whoever does this
- **Port behaviour rather than re-deriving it.** Where a service already worked
  a certain way, check the **external reference material** (see the boxed note
  in `HANDOFF.md` §1) before deciding what the semantics should be. Treat it as
  a source of answers, not as code to copy — it is outside this repository and
  must never become part of the tree.
- Keep the dependency-inversion pattern: services depend on narrow interfaces,
  not each other's concrete classes. It is what makes them testable.
- Add the compile-time contract assertion wherever a service implements an
  interface (`HANDOFF.md` §3.3).

---

## Phase 3 — Renderer

UI direction: **match the app, not the fleet.** The discarded app's UI was good
— it is the quality floor, not a template. This reader's UI should feel like a
reader: content-first, quiet chrome, fast browsing. Redesigning is welcome;
copying the old layout is not required.

> **Tag interaction:** tag chips **cycle on click** — once filters (show only),
> twice blocks (hide), thrice returns to neutral — exactly the source site's
> own interaction. No searchable global tag-filter list: the tag space is far
> too large for that to be usable. Applies everywhere tags appear (gallery
> detail, browse/tag pages, the Settings filter panel) and to all HELIX apps.

- [x] Routing / navigation shell — hash router (`#/dashboard`, `#/discover`,
      `#/library?tab=…`, `#/browse/search?q=…`, `#/gallery/<id>`,
      `#/read/<id>/<page>?offline=1`), tolerant parsing (unknown hashes land
      on the dashboard), top bar (brand, back, global search with `#code`
      jump, Cloudflare/blur/queue/AdShield/account pills, compact custom
      window controls) + icon-only floating bottom dock (Dashboard,
      Discover, Search, Library, Settings; titles in tooltips, count
      badges kept), Back history with per-route scroll restoration. The
      reader route is full-bleed (no top bar, no dock). Filters,
      Blacklist and the download queue are Settings child windows, not
      routes/destinations (`#/settings?filters=1` deep-links the
      filters window).
- [x] **Browse** — popular, latest, search, tag pages. Per-view feed fetching
      over the routed views, **client-side hard filtering with the hidden
      count shown** (`filterGalleries` + account blacklist), search box +
      sort + pagination as routing, org-standard tag chip in the tag view
      header (cycles filter → block → off), SFW blur on covers, loading/
      error/retry states.
- [x] **Gallery detail** — cover, tags, comments, downloads. Cover +
      title/meta, tags grouped by type with the org-standard chip cycle,
      paged comments (load more), local + account favourite toggles,
      collections picker with inline create, pages preview grid
      (click-through into the reader), related galleries, explicit
      Download CBZ / Download Folder buttons with live status
      (queued/downloading/progress → cancel/retry → downloaded + offline
      reading), continue-at-page read label from history, SFW blur on
      the cover.
- [x] **Reader** — single/double/webtoon modes, RTL, fit modes, preload.
      Route-as-position (`navigateReplace` so Back exits, deep links stay
      accurate), cover-solo then 2-3/4-5 double-page pairing, webtoon scroll
      flow with position tracking, mirrored arrows + click halves for RTL,
      fit width/height/original, keyboard control (arrows, A/D, space,
      PageUp/Down, Home/End, Escape, 1/2/3 mode, F fullscreen), in-reader
      HUD (mode buttons, direction toggle, fit select, fullscreen) writing
      through the settings bridge, bottom scrubber, page-number display
      honouring `showPageNumbers`, preload of the next `preloadPages`,
      three backgrounds, history recording (powers Library "resume at
      page N"), and the offline `nh-local://` path through the same code.
- [x] **Library** — the user's library in one place, filtered by tabs:
      Favourites (local), Account favourites (paged grid, signed-out
      prompt), History, Collections, Downloads (downloaded doujins).
      Real data over the bridge: `library.get()` + live `libraryChanged`/
      `downloadProgress` events, per-page progress, and working actions
      (remove favourite, resume at page, clear history,
      create/rename/delete collections, collection contents view with
      open/remove/move-up/down, export/import collections JSON,
      cancel/retry, read offline, open folder, remove download).
- [x] **Settings** — account (nhentai API-key sign-in/out, get-key page,
      global two-way sync, always-available Cloudflare verify), reader,
      downloads (+ queue drawer entry), privacy/PIN, plus entry panels
      opening the Filters, Blacklist and Queue child windows. Filters
      (in their window): tri-state tag chips (filter → block → off,
      `cycleTagChip`) over the active rule lists; hard-hide/account-sync
      toggles; language + page bounds + muted keywords; filter profiles
      (save/apply/update-overwrite/inline rename/delete, active
      highlight); by-type tag browser with search. Reader
      mode/direction/fit/background/preload; download
      format/folder picker/queue tuning; SFW blur, AdShield toggle +
      status, boss key, deep-link opt-in, PIN set/verify/clear — and a
      launch PIN lock overlay whenever a PIN is set.
- [x] **Dashboard** (landing hub) — stat cards (favourites, collections,
      history, downloads + bytes, AdShield blocks, cache entries +
      bytes), Random quick-action (into the reader), and Continue
      Reading / Downloads / Recent Favourites / Collections panels
      over live bridge state (layout follows common media-home
      patterns; Latest uploads live on Discover — 2 rows × 7,
      backfilled — not duplicated here; account status lives in the
      top-bar pill, not a dashboard panel).
- [x] **Discover** — Popular rail + Latest feed (route-held pagination),
      hidden-by-filters and Cloudflare banners, shared `GalleryCard`
      (language badge, page badge, read progress, favourite count) also
      used by Browse. Image loading everywhere goes through `MirrorImage`
      CDN failover (`src/renderer/components/MirrorImage.tsx`).
- [x] i18n across the 12 locales, including RTL layout for `ar`/`he` — one
      file per locale, keys typed against `en` (missing key = compile error),
      placeholder parity tested, `dir`/`lang` set per locale.
- [x] **SFW blur, boss key** — blur covers every preview surface (browse
      grid, gallery cover, library thumbs) with hover-to-reveal; reader pages
      stay clear by design (opening a gallery is the deliberate act). Boss
      key: `BossKeyService` (injectable registrar, re-register on settings
      change, clean dispose); a press hides/shows the actual windows in
      main and broadcasts `bossKey` so the `BossScreen` overlay state
      stays in sync, self-subscribing in the renderer.
- [x] **Polish pass** — tag chip unified on the canonical component:
      `pages/TagChip.tsx` + `pages/chip.module.scss` are used by Gallery,
      Browse (tag header) and Settings (rule list); the local copies and
      their styles were removed.

**Verify:** `node scripts/dev/start.mjs` runs the app; each page renders real
data; keyboard shortcuts work; RTL locales lay out correctly.

---

## Phase 4 — Asset generation

Brand and installer imagery is committed in-repo; this repo carries no
per-repo generation scripts (see `HANDOFF.md` §5.1).

- [x] App icons — PNG size set, multi-frame `.ico`, `.icns`, public/web
      icon copies (`.github/branding/` + `build/icons/`)
- [x] Marketing banners + social/OG cards (`.github/branding/`)
- [x] Setup sidebar + DMG art (central-face crop, grayscale, subtle
      blur, per-theme tint) committed in
      `src/installer/renderer/assets/`

> The old `header.bmp` generator conflict is resolved by removal: the
> Inno-era art generators/files were deleted with the installer rework;
> no per-repo rendering scripts remain.

**Verify:** committed assets exist at the expected paths with the
expected filenames/dimensions and match the brand palette (visually
checked); nothing in this repo runs a generator.

---

## Phase 5 — Verification

There is no in-repo test suite. Verification is:

- **Typecheck** — `node scripts/check/typecheck.mjs` (both TS projects)
- **Lint** — `node scripts/check/lint.mjs`; warnings fail
- **Build** — `npm run build`
- **Packaging changes** — a full `npm run package` on the target OS

**Verify:** the four commands above are clean, and every script entry
point honours `--dry-run` (prints its plan, changes nothing).

---

## Phase 6 — Packaging + installer

Two sub-phases kept deliberately apart, so a broken build is attributable.

### 6a — Custom Setup shell + NSIS engine installer

Windows installs use a **custom Electron wizard UI** (`src/installer/`)
driving an embedded **NSIS engine** silently, delivered as one portable
single-file exe (C# launcher stub, payload zip embedded). This replaces
the interim Inno Setup design entirely (removed before shipping — its
baked-background layout fought every geometry requirement); see
`HANDOFF.md` §4. Because the engine is NSIS, legacy NSIS users
**update in place** under their existing uninstall entry — no
uninstall-first migration:

- [x] Custom Electron installer UI (`src/installer/`) — XP-fluid
      top/bottom bars with bevels, full-height square sidebar (generated
      art + icon/text overlay), content bevel with CSS padding, custom
      radios/checkboxes/license box/progress; system light/dark via
      `nativeTheme`
- [x] Embedded NSIS engine (`src/installer/nsis/engine.nsi`, silent)
      compiled by makensis from the packaged payload: files, shortcuts,
      uninstall entry, milestone logging for shell status
- [x] Existing-install detection (registry scan incl. legacy NSIS) with
      **Update / Repair / Uninstall** choices + remove-all-data toggle
      (off by default); license skipped when detected; update/repair
      reuse the detected uninstall key for true in-place upgrade
- [x] Single portable exe: C# launcher stub embeds the payload zip,
      extracts to a stamp-cached temp dir, forwards args/exit code.
      Final artifact: `build/installer/release/NH-Reader-setup.exe`
- [x] Build order/guards: `all.mjs` sequences package → installer;
      standalone installer build refuses a stale app payload;
      `--no-installer` opt-out; intermediates consolidated under
      `build/installer/staging/` + `payload/`, cleaned post-build
- [x] Silent mode (`/S` plus translated `/VERYSILENT`/`/DIR=`/`/TASKS=`
      flags) with exit codes (verified)
- [ ] Code signing — **existing org cert** via osslsigncode: engine
      before embedding + final exe; NSIS-generated uninstaller signing
      workflow still to solve

**Verify:** ✅ locally (unsigned) — fresh install → detected update
(maintenance choices + license skip) → uninstall choice, all exit 0
with data-preservation semantics verified in-page; typecheck and lint
clean. Signing lands with the item above.

### 6b — Replace electron-builder packaging
```
vite build → dist/ · tsc → dist-electron/ · copy prod deps → node_modules/
@electron/asar@4 → app.asar · copy Electron binary → rename · flip fuses
```
- [x] Rewrote `scripts/build/package.mjs` to do the above instead of delegating
      (lockfile-resolved prod-deps closure, per-platform unpacked layout,
      hardened fuse flips, `--no-fuses` escape hatch; cross-packaging
      explicitly refused — build on the target OS)
- [x] Dropped `electron-builder` from `devDependencies` (and the dead
      builder `build` config + now-unneeded `overrides` pins)
- [x] Linux layout verified on a real Ubuntu guest (build + package
      produced `linux-x64/` with the `nh-reader` binary and
      `resources/app.asar`; GUI smoke pending on a Linux host)
- [ ] Verify the macOS `.app` layout on its own OS (code exists in the
      packager; execution requires a macOS host — see 6c)

**Verify:** ✅ done for Windows — `npm audit` returns **0** vulnerabilities,
`npm install` shows no deprecation warnings (the
`inflight`/`rimraf@2`/`glob@7` chain is gone, 229 packages removed), and
the packaged app launches (renderer from `app.asar`, live bridge data,
worker-thread CBZ download + offline read).
Exe icon/version stamping uses `resedit` (pure JS; Electron archived the
`rcedit` npm package unmaintained and its packager migrated the same way).

### 6c — macOS distributable (DMG)

- [ ] DMG creation in the packager (hdiutil on a mac host; app +
      Applications symlink, branding-kit background)
- [ ] Code signing + notarization with the existing certificates
      (`--sign` wiring)

**Verify:** on a macOS host, package, mount the DMG, and smoke-launch
the `.app`.

### 6d — Linux distributable (.deb + tarball)

- [ ] `.deb` in the packager (dpkg-deb; desktop entry + icon from the
      branding kit; user data preserved across upgrade/remove)
- [ ] Portable `.tar.gz` of the unpacked layout

**Verify:** on a Linux host, build both artifacts; install the `.deb`
and smoke-launch under xvfb.

---

## Phase 7 — Docs alignment

Audited against the source; `HANDOFF.md` and this roadmap were corrected
the same day (shell description, revival status). Remaining, verified
against the current tree:

- [x] Repo-root `README.md` written from `package.json` facts (plus the
      standard root set: LICENSE, SECURITY.md, CODE_OF_CONDUCT.md)
- [x] No `win.target` installer config exists in `package.json` — the
      Phase 6a Setup shell + NSIS engine (`src/installer/`,
      `scripts/build/installer.mjs`) owns Windows installs inside the
      package pipeline; portable-artifact claims now match the code
- [ ] `.github/branding/README.md` is toolkit-generated — re-verify its
      file matrix whenever the branding kit is regenerated
- [x] Workflows present in `.github/workflows/` (release, pages,
      codeql, label/triage/stale automation, announce-to-hub,
      cleanup-runs); there is no CI/test workflow

**Verify:** grep the repo for stale terms and find nothing that contradicts the
code.

---

## Backlog

- **Custom brand icon set (future swap)** — UI icons now use Lucide
  SVGs (consistent stroke set, exact sizes, fills where beneficial:
  favourited hearts, working shield). A bespoke generated set could
  replace them later for a unique brand look; glyph characters are
  gone from interactive surfaces either way.
- `electron-log` for main-process file logging — a `console.log` from main
  disappears in a packaged app
- Decide whether the asset/image tooling needs modernising, and if so how
- Consider `@tanstack/react-query` once the renderer has real server state

### Not needed — do not add

- **FFmpeg / media processing.** This app's content is image galleries
  (JPEG/PNG pages in CBZ). There is no video, no audio and no transcoding work,
  so a media library would have nothing to operate on. Image manipulation — if
  ever needed — belongs to the image tooling in `HANDOFF.md` §5.1, not FFmpeg.

---

## Phase 8 — Standalone Android app (Capacitor) — ✅ complete & verified (2026-12-18)

- [x] **Capacitor foundation:** `@capacitor/{core,cli,android,app,browser,preferences}` in `devDependencies`, `capacitor.config.ts` (`com.helixorigin.nhreader`, HTTPS scheme), `viewport-fit=cover`, adaptive icons synced, hardened `AndroidManifest.xml` (`allowBackup=false`, `usesCleartextTraffic=false`, `network_security_config.xml`), restricted `file_paths.xml`, `abiFilters` (`arm64-v8a`, `armeabi-v7a`, `x86_64`), dynamic `VERSION` code/name, optional release keystore signing, ProGuard keep rules, and `scripts/build/android.mjs`.
- [x] **Mobile UI consolidation & touch reader:** 5-tab mobile bottom dock with labels (`Home`, `Browse`, `Library`, `Downloads`, `Settings`), top `Discover` · `Date` · `Search` segmented switcher, 2-column responsive grids, full-screen filter/blacklist sheets, touch-zone + horizontal-swipe reader with HUD toggle, and hiding desktop-only Settings controls on mobile.
- [x] **Native Android services & CI/release:**
  - `HelixSecureStoragePlugin.java`: AndroidKeyStore AES-256-GCM encrypted storage for API keys and salted PBKDF2-SHA256 PIN verifier.
  - `HelixCloudflarePlugin.java`: interactive WebView dialog sharing the system WebView User-Agent and flushed `cf_clearance` session cookies with `CapacitorHttp`.
  - `HelixDownloadsPlugin.java` + `HelixOfflineWebViewClient.java`: multi-mirror background downloads, `.tmp/`-staged STORE-mode CBZ packing with `CRC32`, zero-extraction offline streaming over `https://localhost/__nh_offline__/...`, and `FileProvider` share handoff.
  - GitHub Actions `build-android` + `attach-android` + `<!-- slot:android-apk -->` integrated into `.github/workflows/release.yml`, `release-scan.yml`, and `ci.yml`.

**Verify:** `node scripts/check/typecheck.mjs`, `node scripts/check/lint.mjs`, `node scripts/build/all.mjs --no-package`, `node scripts/build/android.mjs --sync-only`, and `helix-test-lab` global suite all pass cleanly (0 failures).

---

## Phase 9 — Standalone iOS app (AltStore & IPA managers) — 📋 planned next

- [ ] `@capacitor/ios` platform setup (`ios/` project with minimal personal-team / re-signable entitlements so free Apple ID signing works without paid-developer capabilities).
- [ ] Native Swift plugins mirroring Android capabilities (Keychain secure storage, `WKURLSchemeHandler` offline CBZ/folder streaming, interactive `WKWebView` Cloudflare session sharing, and `UIActivityViewController` / Files export).
- [ ] Automated CI `.ipa` packaging (`Payload/App.app` layout, zero `__MACOSX` entries) compatible with AltStore, SideStore, and non-jailbreak App Store IPA managers, plus HTTPS AltStore source JSON metadata.

---

## Maintenance Queue (completed locally 2026-12-18)

- [x] **Browse backfill cursor pagination & 4×7 row cap (`src/renderer/app/feedPaging.ts`, `src/renderer/pages/BrowsePage.tsx`):** replaced overlapping start-page backfill with deterministic `(serverPage, offset)` cursor tracking + seen-ID deduplication across virtual pages, capped desktop Browse to at most 4 rows × 7 (28 items) with bounded `maxServerPages = 6` to avoid upstream 429 walls, and trimmed incomplete bottom rows into `nextCursor` when more pages remain.
- [x] **Split installer extraction, Welcome prep progress & Electron runtime cache (Option 1):** built and verified the split-resource single-file installer (`embedded.zip` Electron runtime cached by runtime stamp + standalone `app.asar` refreshed in place + `engine.exe` extracted in the background/on-demand via `--extract-engine` with live percentage progress on the Welcome page gating `Next` until ready, plus updated splash copy; `HELIX_INSTALL_DRYRUN=1` `/S` cold + warm cache verified).
- [x] **Portal table row/column wrapping fix:** updated `portal/_sass/content.scss` and `portal/scripts/build-pages.mjs` (`.prose-table-wrap`, header `nowrap`, natural word wrapping) so table rows/columns size cleanly without forced mid-cell wrapping.
- [x] **Release workflow failure-issue error logs & bounded autofix PR:** updated `.github/workflows/release.yml` and `.github/workflows/release-scan.yml` to capture actual failed job/step error snippets in tracking issues and trigger bounded safe autofix PR attempts (strictly manual maintainer approval; auto-merge disabled; breaking fixes auto-rejected).

---

## Standing rules

1. **Verify, don't assume.** Several defects in this project so far were in the
   tests rather than the code, and several plausible-sounding claims in the
   docs were false.
2. **`npm install` rewrites `package.json` with CRLF.** Repo convention is LF.
3. **`HANDOFF.md` and `ROADMAP.md` describe this project.** Keep them about the
   work as it stands — not a log of abandoned approaches.
4. **External reference material stays external.** Consult it, never integrate
   it. No path in the project may point at it, and it must never appear in the
   tree, the build, or the documentation as though it were part of this work.

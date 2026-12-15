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
| 2 — Main-process services | 🟡 4 of 7 services |
| 3 — Renderer | ⬜ not started |
| 4 — Asset generation (`@imagemagick/magick-wasm`) | ⬜ not started |
| 5 — Test suite to full coverage | 🟡 136 tests, 5 suites |
| 6 — Packaging + .NET installer | ⬜ not started |
| 7 — Docs alignment | ⬜ not started |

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
      api, auth, downloads, adshield) and a contract-completeness test fails
      the suite if any channel is ever left unregistered again.
- [ ] **Transfer acceleration** for downloads and streaming. Earlier attempts
      were slow even on fast hosts. One shared layer: segmented parallel
      fetch over HTTP Range requests for large files, mirror-aware routing
      with fastest-mirror probing (the CDN config lists several image
      servers), keep-alive + pipelining, adaptive concurrency. Must serve
      page downloads, CBZ export, *and* the reader's streaming paths.
      Provider-side acceleration (S3-TA style) is not available here — the
      gains are client-side saturation and stall elimination. Benchmark
      before/after on the test VM and on Windows.

**Verify:** `node scripts/check/typecheck.mjs` clean · `node scripts/test/unit.mjs`
green with a new suite per service · the app starts and the Library/Settings
panels show real data rather than placeholders.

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
- Put new suites in `tests/unit/` and build shared fixtures in
  `tests/helpers/` — do not duplicate stub wiring across suites.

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

- [x] Routing / navigation shell — hash router (`#/browse/search?q=…`,
      `#/gallery/<id>`, `#/read/<id>/<page>?offline=1`), tolerant parsing,
      sidebar navigation with active state. Pages mount from `pages/`.
- [x] **Browse** — popular, latest, search, tag pages. Per-view feed fetching
      over the routed views, **client-side hard filtering with the hidden
      count shown** (`filterGalleries` + account blacklist), search box +
      sort + pagination as routing, org-standard tag chip in the tag view
      header (cycles filter → block → off), SFW blur on covers, loading/
      error/retry states.
- [x] **Gallery detail** — cover, tags, comments, download action. Cover +
      title/meta, tags grouped by type with the org-standard chip cycle,
      paged comments (load more), and a download action with live status
      (queued/downloading/progress → cancel/retry → downloaded + offline
      reading), SFW blur on the cover.
- [x] **Reader** — single/double/webtoon modes, RTL, fit modes, preload.
      Route-as-position (`navigateReplace` so Back exits, deep links stay
      accurate), cover-solo then 2-3/4-5 double-page pairing, webtoon scroll
      flow with position tracking, mirrored arrows + click halves for RTL,
      fit width/height/original, keyboard control (arrows, space, PageUp/Down,
      Home/End, Escape), page-number overlay honouring `showPageNumbers`,
      preload of the next `preloadPages`, three backgrounds, history recording
      (powers Library "resume at page N"), and the offline `nh-local://` path
      through the same code.
- [x] **Library** — favourites, history, collections, downloads. Real data
      over the bridge: `library.get()` + live `libraryChanged`/
      `downloadProgress` events, per-page progress merged into the Downloads
      tab, and working actions (remove favourite, resume at page, clear
      history, create/rename/delete collections, cancel/retry, read offline,
      open folder, remove download).
- [x] **Settings** — filters (with profiles), reader, downloads, privacy/PIN.
      Tri-state tag chips (filter → block → off, `cycleTagChip`) over the
      active rule lists; hard-hide/account-sync toggles; language + page
      bounds + muted keywords; filter profiles (save/apply/inline rename/
      delete); reader mode/direction/fit/background/preload; download format/
      folder picker/queue tuning; SFW blur, boss key, PIN set/verify/clear.
- [x] i18n across the 12 locales, including RTL layout for `ar`/`he` — one
      file per locale, keys typed against `en` (missing key = compile error),
      placeholder parity tested, `dir`/`lang` set per locale.
- [x] **SFW blur, boss key** — blur covers every preview surface (browse
      grid, gallery cover, library thumbs) with hover-to-reveal; reader pages
      stay clear by design (opening a gallery is the deliberate act). Boss
      key: `BossKeyService` (injectable registrar, re-register on settings
      change, clean dispose) + `bossKey` event → `BossScreen` overlay
      toggling, self-subscribing in the renderer.
- [ ] **Polish pass** — unify the tag chip: `pages/TagChip.tsx` +
      `pages/chip.module.scss` are canonical (Gallery uses them); Settings
      and Browse still carry local chip copies/styles to be migrated.

**Verify:** `node scripts/dev/start.mjs` runs the app; each page renders real
data; keyboard shortcuts work; RTL locales lay out correctly.

---

## Phase 4 — Asset generation

Brand and installer imagery, generated by `scripts/assets/*.mjs` using
`@imagemagick/magick-wasm` (see `HANDOFF.md` §5.1 for the API constraints —
they are not obvious and they are all verified).

- [ ] `scripts/assets/_magick.mjs` — shared helper: one-time WASM init, font
      registration, `MagickColor`/`MagickReadSettings` helpers, the
      ellipse-via-roundRectangle helper, and the bytes-only IO boundary
- [ ] `generate-icons.mjs` — PNG size set, multi-frame `.ico`, `.icns`,
      public/web icon copies
- [ ] `generate-banners.mjs` — marketing banner set
- [ ] `generate-social-preview.mjs` — OG / social cards
- [ ] `generate-installer-art.mjs` — `sidebar.bmp`, `dmg-background.png`
- [ ] `generate-installer-header.mjs` — `header.bmp` (24-bit `Bmp3`)

> **Resolve the `header.bmp` conflict.** Two generators have historically
> written the same path with different sizes. Decide one canonical size and
> make exactly one generator own that file.

**Verify:** each generator runs (`node scripts/assets/<name>.mjs`) and produces
its outputs with the expected filenames and pixel dimensions; the produced
artwork is checked visually against the brand palette.

---

## Phase 5 — Test suite to full coverage

Currently unit + contract tests for the pure/service layer.

- [ ] **Integration** — cache against real temp dirs (done), store, CBZ
      round-trip, worker↔main messaging
- [ ] **Archive security** — path traversal (`../`, absolute paths),
      symlink/reparse escape, decompression-bomb caps, clean rollback on failed
      extraction. Applies to both the custom ZIP path and the non-ZIP adapters.
- [ ] **Component** — React UI with `@testing-library/react` + a DOM
      environment (`jsdom` or `happy-dom`)
- [ ] **Golden/fixture regression** — parser suites against captured payloads,
      with one shared fixture loader and a single "update goldens" workflow
- [ ] **Contract tests with mocked transports** — extend `tests/helpers/transport.ts`
- [ ] **Electron main-process** — extend `tests/helpers/electronMock.ts` beyond auth
- [ ] **Visual/asset regression** — assert generated images have expected
      dimensions/format; cheap, and protects the asset pipeline
- [ ] **Smoke / e2e** — decide Playwright vs reusing `scripts/check/live-smoke.mjs`

Target layout stays idiomatic Vitest — organised by test type, no numeric
prefixes:

```
tests/
  setup.ts
  helpers/          fixtures, tempDir, transport, electronMock, golden loader
  unit/
  integration/
  component/
  contract/
  e2e/
```

**Verify:** `node scripts/test/unit.mjs` covers every directory above; adding a
test requires only a new file plus imports from `tests/helpers/`.

Also: `isolate: false` in `vitest.config.mts` saves ~500ms of worker startup
across 5 files.

---

## Phase 6 — Packaging + .NET installer

Two sub-phases kept deliberately apart, so a broken build is attributable.

### 6a — Installer first (gets the design control)
- [ ] `Setup.exe` native bootstrapper — probe for
      `Microsoft.WindowsDesktop.App >= 10`, download and silently install the
      runtime if missing, then launch the installer
- [ ] WPF installer — full custom dark UI in the brand palette
- [ ] Install modes: Per-user (default) · Per-machine (UAC) · Portable
- [ ] In-place upgrade: detect existing install, close a running app, migrate
      settings, remove stale files from the previous version
- [ ] Uninstall: registry entries, shortcuts, data-vs-app separation
- [ ] Silent mode (`/S`) with exit codes for CI/winget
- [ ] Code signing — **reuse the certs in `D:\Tools\Certificates`**

**Verify:** install → run → upgrade over the top → uninstall, on a clean VM, in
all three modes.

### 6b — Replace electron-builder packaging
```
vite build → dist/ · tsc → dist-electron/ · copy prod deps → node_modules/
@electron/asar@4 → app.asar · copy Electron binary → rename · sign
```
- [ ] Rewrite `scripts/build/package.mjs` to do the above instead of delegating
- [ ] Drop `electron-builder` from `devDependencies`
- [ ] Decide the macOS `.dmg` / Linux `AppImage`+`deb` path — stay on
      electron-builder for those platforms, or give them their own

**Verify:** `npm audit` returns **0** vulnerabilities and `npm install` shows no
deprecation warnings, *and* the packaged app still launches.

> The remaining 8 moderate findings all live under
> `electron-builder-squirrel-windows` (unused — NSIS only). Replacing packaging
> removes them entirely. Forcing `rimraf@6` might also work, but `temp@0.9.4`
> uses the callback API that rimraf v4+ removed, so it needs a real NSIS
> package build to prove safe. 6b is the reliable route.

---

## Phase 7 — Docs alignment

The documentation in this repo currently contradicts the code in several places.
Work through it and confirm each against the source before changing it:

- [ ] Portable Windows build is claimed but `win.target` is nsis-only
- [ ] Android/Capacitor references remain though those were removed
- [ ] Dependency versions quoted in docs are stale (Electron, Vite)
- [ ] Playback speed documented as up to `4x`; code caps at `2x`
- [ ] Output directory documented as `release/`; actual is `build/release`
- [ ] `.github/branding/README.md` banner matrix lists files no generator
      produces and omits some that it does
- [ ] `build/installer/header.bmp` has conflicting size specs and two
      generators writing the same path
- [ ] `scripts/check/live-smoke.mjs` and `lists-parser-offline.mjs` reference
      build output paths that no longer match the layout
- [ ] Node version claims disagree with each other and with CI

**Verify:** grep the repo for stale terms and find nothing that contradicts the
code.

---

## Backlog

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

# Changelog

All notable changes to **NH Reader** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.9.1] - 2026-12-25

### Added

- **Halloween seasonal icons (Oct 1–31):** new Halloween icon variant wired across all 5 platforms (Windows, Linux hicolor, macOS, Android, iOS) alongside Christmas (Dec 1–25) and New Year (Dec 31 + Jan 1).

### Fixed

- **Linux desktop menu categories:** updated the `.desktop` template, AppStream metainfo, and fallback desktop entry to declare `Categories=Network;AudioVideo;` so NH Reader appears under both **Internet** and **Multimedia** on FreeDesktop/KDE menus.
- **System dark/light color mode & accent detection across all OSes and Linux DEs:** native color-mode detection now checks Windows `UISettings`, macOS `AppleInterfaceStyle`, and the full Linux chain (`GTK_THEME`, XDG Desktop Portal `org.freedesktop.appearance`, GNOME/Budgie `gsettings`, KDE `kdeglobals`, XFCE `xfconf-query`, Cinnamon/MATE, and GTK 3/4 `settings.ini`), paired with explicit CSS `color-scheme` and focus re-checks so Linux desktops (including Debian 13 KDE) match the active OS theme and accent color accurately.
- **Non-Windows compile failures:** the Windows-only holiday icon `resource_id` is now cfg-gated to Windows (it was dead code under `-D warnings` on Linux/macOS), and the mobile holiday-icon loader is cfg-gated to desktop (it referenced the desktop-only holiday module on Android/iOS). All v0.9.9 non-Windows legs failed on these; Windows was unaffected.
- **NSIS sidebar image renders:** `nsis/sidebar.bmp` was a BITMAPV4HEADER BMP, which NSIS MUI rejects at compile time (`warning 5040: Unsupported format`) and silently drops, leaving the installer welcome page blank. The BMP is rewritten with a classic BITMAPINFOHEADER (same pixels, 164x314x24); makensis now accepts and embeds it (verified locally).

### Changed

- **Holiday icon switching restored (all platforms):** seasonal icons apply automatically again — Windows (Task Scheduler + shortcut repointing), Linux (systemd user timer + XDG desktop-entry shadow), macOS (Dock tile while running), Android (launcher activity-alias), and iOS (alternate app icon). The variant `.ico` files continue to ship inside the exe and as standalone files for manual shortcut use.
- **Downloads: manual-only with embedded metadata:** the official bulk-endpoint fallback is removed (its archives carry no metadata, and per-page manual downloading is faster); CBZ downloads now pack a `metadata.json` entry (id, title, page count, tags, download date) alongside the pages.
- **Regenerated stamped branding kit:** refreshed dark/light banners, social cards, and embedded vector logo assets.

- **Holiday icons also shipped as files:** the Christmas/New Year `.ico` files now ship as bundle resources alongside the exe-embedded runtime-switching resources, so Windows users can point any shortcut at a holiday icon manually. Date-based switching itself stays in the app template (no background service).
- **Windows holiday switching via Task Scheduler:** Windows registers a per-user scheduled task (daily + at-logon, least-privilege, no elevation) on first launch; its shipped PowerShell script repoints this app's shortcuts at the holiday icon on variant dates (Christmas Dec 1–25, New Year Dec 31 + Jan 1) and back to the default afterwards — so switching happens on boundary days even when the app never launches. The NSIS uninstaller removes the task (kept across updates). The same daily task also checks the app's official GitHub repo for the latest published release and records it in an app-data state file (surfaced in-app); its desktop balloon follows the app's notification toggle (enabled-marker file) like every other notification.
- **Build invocation cleaned up:** release legs pass `-p/-a/--bundle-targets` explicitly and `--config windows-signing.conf.json` (a plain Tauri merge config) when signing is prepared, instead of generating a consolidated `build.config.json`. Taurifier's `--config` no longer conflates builder keys with the Tauri merge.
- **Release rollback:** the patch releases between v0.9.0 and this version shipped with incomplete download sets and have been withdrawn. This release resumes from v0.9.0 — the last complete release — and restores the full asset set, including the previously missing Linux x64 `.rpm`.

## [0.9.9] - 2026-12-24

### Fixed

- **Outer installer signing after inner signing:** every Windows leg built and inner-signed successfully in v0.9.8, but the staged NSIS setup exe itself was left unsigned (`NotSigned`), so signature verification failed and no Windows artifacts were uploaded. The staged setup/MSI are now signed with osslsigncode after bundling (the same inner-then-outer order as the Electron builds); the earlier skip-outer-when-inner-configured gate is gone.

### Changed

- **New default icon:** the plated master (solid black tile, bevel, inset hairline) with the current nhentai art centred in the art area, icon sets regenerated from it.
- **Holiday icon variants at runtime:** Christmas (Dec 1-25) and New Year (Dec 31 + Jan 1) variants are embedded in the exe and selected by the app itself at startup by local date — window/tray icons swap and Windows shortcuts repoint at the matching icon resource; default icon resumes outside those windows. The installer also gains the Taurifier sidebar image.

## [0.9.8] - 2026-12-24

### Fixed

- **Unquoted sign-script path in the signing merge config:** single quotes around the absolute `sign-windows.ps1` path were passed through doubled by the bundler (`''D:\...\sign-windows.ps1''`), so pwsh rejected the argument and every Windows leg failed at inner signing (v0.9.7). The path now goes unquoted (runner workspace paths contain no spaces).

## [0.9.7] - 2026-12-24

### Fixed

- **Absolute sign-script path in the signing merge config:** the bundler invokes the custom sign command from a working directory where the relative `scripts/sign-windows.ps1` path does not resolve, failing every Windows leg at inner signing (v0.9.6). The generated merge config now carries the absolute checkout path.

## [0.9.6] - 2026-12-24

### Fixed

- **Custom Windows sign command skips foreign-arch PEs:** Tauri's built-in signtool signing fails the bundle on foreign-arch PE resources ("file format cannot be signed because it is not recognized"); signing now goes through `scripts/sign-windows.ps1`, which signs only host-arch PEs.
- **Android builds retry transient Maven 429s** (3 attempts, 45s backoff), and Android/iOS attach jobs fail loudly when a needed platform staged nothing instead of passing with manual-build rows only.

## [0.9.5] - 2026-12-24

### Fixed

- **Bundle directory resolved after the build:** the find-based bundle resolution ran before the build invocation, where the output dir does not exist yet — `find` exited 1 under `pipefail` and killed every desktop leg before compiling (v0.9.3 release). Resolution now runs after each branch's build, before the copies that consume it.

## [0.9.4] - 2026-12-24

### Fixed

- **Complete PE version metadata on Windows binaries:** bundle publisher/copyright and purpose-written short/long descriptions are now set, so the app exe and installers carry CompanyName/LegalCopyright instead of empty metadata (which draws Defender static-analysis flags even when signed). Note upstream Tauri derives FileDescription from the product name; the descriptions complete the remaining metadata and bundle descriptions.

## [0.9.3] - 2026-12-24

### Changed

- **Windows inner signing + consolidated build config:** release legs now sign the inner app exe during bundling (certificateThumbprint + RFC 3161 timestamp from the org codesigning secret via a CI-generated Tauri merge config) instead of only the outer installer afterwards, and desktop legs build through one consolidated `build.config.json` (platform/arch/bundleTargets + tauri merge) consumed via Taurifier's programmatic API. Taurifier lock bumped to 53.2.5.

## [0.9.2] - 2026-12-24

### Fixed

- **Builder bundle dir resolved by search:** desktop legs copied bundles from a guessed `<Product With Spaces>-tauri` path, but the builder strips spaces on Linux (`NHReader-tauri`), failing the copy after a successful build. The bundle directory is now located with `find` over the builder output.
- **Assets table hidden until filled:** publish emits only the heading and invisible slot markers; the table header and each platform's rows appear only when that platform's attach fill edits its dedicated slot (previously pending rows rendered as broken raw text around the markers).

## [0.9.1] - 2026-12-24

### Changed

- **Dependencies:** chore(deps): bump @helix-origin-dev/taurifier to 53.2.4 (lockfile) (automated Dependabot patch release)

## [Unreleased]

## [0.9.0] - 2026-12-23

### Added

- **Taurifier (Tauri v2) rebuild:** the app now runs as a Taurifier-template React app in native platform webviews (stock platform user agent) with a `window.desktop` bridge over Tauri plugins and the SQLite store — replacing the Electron shell and its retired hidden-browser extraction. Existing installs must uninstall and reinstall once; app data carries over via the same stable identifier where the store migrates it.
- **System-derived device theme:** palettes derive entirely from OS system colors (Canvas/CanvasText/AccentColor color-mix derivations, WinRT UISettings accent/background/foreground on Windows) with `system-ui` type; system light/dark always, light mode dimmed ~10% for eye comfort. No custom titlebar on desktop — native window chrome owns title and controls.
- **Purpose-built dashboard:** cycling Popular hero, stats row, Continue Reading carousel, favourites cover wall beside a stacked Downloads/Collections sidebar, Read Later strip, and Latest rail — dynamically sized to any display.
- **Combined download manager:** manual parallel per-page downloading first with automatic fallback to nhentai's official bulk endpoint (`POST /galleries/{id}/download`), a persistent queue that survives restarts, and Remove on queued/active/failed/cancelled jobs.
- **Dynamic grids with pagination:** every grid sizes from the actual rendered width (shared grid hook, display-capped) and paginates in the bottom bar whenever content exceeds one page — Browse, Library (favourites, downloaded, history, collections), and Gallery related galleries.
- **Collections as cover tiles:** overview tiles use the first item's cover art; opened collections render as in-card grids with reorder/remove actions.
- **iOS support:** unsigned ad-hoc IPA builds for external resigning (AltStore/SideStore-class tools), alongside Windows, macOS, Linux, and Android.
- **Proper app structure:** builds assemble in `src-tauri/target/build/<channel>/` (exe + loader DLLs + loose `resources/` internals served at runtime) and installers package from those binaries — no portable self-contained exe; the NSIS installer's Portable mode is the portable option. Taurifier is taken as a `latest`-tracking devDependency (lockfile-pinned per checkout).

### Changed

- **Login is the gate:** there is no SFW toggle. Signed-out sessions are always blurred and show no local content; clicks outside Settings route to the login section. Settings order is login/account first, with Language in Accessibility.
- **Settings layout:** balanced masonry card grid with the account card full-width on top; debug-logging toggle removed (devtools disabled in the template config).
- **Bottom bar:** back button left, dock navigation centered, pagination right — one flush row.
- **Dependencies:** sass `^2.2.0`, TypeScript `^7.1.2`, lucide-react `^1.94.0`, `@types/react` `^19.3.4` (vite lock at 8.4.5), applied directly on the rebuilt tree; dependabot patch-release automation now derives versions from the higher of `VERSION`/`package.json` so automated patch bumps can never regress stamps.

### Fixed

- **Local covers:** downloaded and collection covers render from the bridge cover URLs (no Electron protocol), and `MirrorImage` no longer blanks locally-constructed summaries that carry only a resolved thumbnail URL.
- **Random:** the random endpoint returns only a gallery id; the app now fetches that gallery directly instead of re-drawing from Latest.

- **Release packaging:** the first `0.9.0` release attempts failed without attaching any assets (builder npm-path resolution on POSIX, a builder workspace peer-dependency install error, ungated desktop-only Rust surfaces breaking mobile compiles, a `.cargo/config` target redirect breaking mobile library lookup, and a stale macOS title-bar API import). All are fixed in Taurifier `53.2.1`–`53.2.3` and NH itself (cfg gates, mobile module merge, warnings-as-errors), verified through the lab's per-platform build workflow before re-release.

## [0.8.0] - 2026-12-18

### Added

- **Dual-Phase API Engine (`BrowserAPIEngine` + `NhentaiFeedEngine`):** introduced an event-driven, zero-polling hidden Chromium browser-session background service (`src/main/services/browserApiEngine.ts`, `images: false`, persistent `persist:nhentai` session, genuine desktop Chrome UA, disposed on quit) coupled to a main-process local filter and deterministic disjoint ID-slot engine (`src/main/services/nhentaiFeedEngine.ts`, `api:feedPage`) backed by extended in-memory + persistent disk cache TTLs (`PersistentCache`).

### Changed

- **Strict 4×8 desktop / 1×8 mobile grid & flush covers (`BrowsePage.tsx`, `DiscoverPage.tsx`, `browse.module.scss`, `gallerycard.module.scss`):** standardized desktop grids to strictly **4 rows × 8 doujins (32 slots)** with 1×8 Popular rails, single-column max-8 mobile layout, and edge-to-edge `object-fit: cover` cover viewports; replaced renderer-side multi-page backfilling with main-process disjoint ID-slot paging (zero duplicates across pages, zero API calls on revisit/Back).
- **Strict packaging icon checks (`scripts/build/package.mjs`):** packaging now fails fast if required platform icons (`windows/icon.ico`, `macos/icon.icns`, Linux AppImage icon, or `build/icons/`) are missing.

### Fixed

- **App icon path regression & Windows AUMID (`src/main/services/appIcon.ts`, `src/main/platform/*`, `src/main/index.ts`, `scripts/_iconStamp.mjs`):** restored per-OS `iconFile` resolution under `build/icons/<os>/<icon>`, passed native `.ico` paths to `win.setIcon()` at creation and `ready-to-show`, added `app.setAppUserModelId('com.helixorigin.nhreader')`, wired `appIcon` into `AuthService`, restricted runtime icon fallback strictly to the packaged app executable (never framework `electron.exe`), and stamped dev Electron binaries during `dev`/`cdp-smoke` runs.
- **Navigation & gallery polish (`useRoute.ts`, `App.tsx`, `GalleryPage.tsx`, `ReaderPage.tsx`, `LibraryPage.tsx`):** replaced `window.history.back()` with an owned non-looping history stack, allowed `fullscreen` permission for Reader, fixed Retry/Related/on-demand Comments/offline-first Resume, and styled cards with Modern-XP panels.

## [0.7.1] - 2026-12-18

### Fixed

- **Browse backfill cursor pagination & 4×7 page cap (`feedPaging.ts`, `BrowsePage.tsx`):** replaced start-page-only backfill with deterministic `(serverPage, offset)` cursor pagination, `seenIds` deduplication across pages, bounded `maxServerPages = 6`, `4×7` (28-item) desktop page target, and partial bottom-row rollover into `nextCursor` so grids stay full without duplicating previous pages or hitting upstream API walls.
- **Portal table wrapping:** updated shared `portal/_sass/content.scss` and `portal/scripts/build-pages.mjs` (`ASSET_VERSION = '20261218a'`) for horizontal overflow wrapping and clean table columns.

### Changed

- **Split installer resources & Welcome prep progress (`scripts/build/installer.mjs`, `Launcher.cs`, `main.cjs`):** separated setup payload into `embedded.zip` (Electron runtime cached by `runtimeStamp`), standalone `app.asar` (refreshed in place by `appStamp`), and standalone `engine.exe` (`--extract-engine` with progress reporting), updated splash wording, and added Welcome-page engine-prep progress gating `Next` until ready (`/S` waits automatically).
- **Release failure logs & autofix workflow wiring:** updated `.github/workflows/release.yml` and `.github/workflows/release-scan.yml` with failing-step error-log extraction and bounded autofix PR chaining.

## [0.7.0] - 2026-12-18

### Added

- **Standalone Android app (Capacitor):** builds standalone universal Android APKs via `@capacitor/android` (`com.helixorigin.nhreader`) with hardened Android manifest/network rules, `HelixSecureStoragePlugin` (AndroidKeyStore AES-256-GCM + salted PBKDF2-SHA256 PIN), `HelixCloudflarePlugin` (isolated interactive WebView syncing `cf_clearance` cookies), `HelixDownloadsPlugin` + `HelixOfflineWebViewClient` (multi-mirror page fetches, `.tmp/`-staged STORE-mode CBZ writer with `CRC32`, zero-extraction offline reader), 5-tab mobile navigation with touch/swipe reader gestures, and automated APK build/attach jobs in `release.yml` and `release-scan.yml` (release signing gated behind `ANDROID_KEYSTORE_*` org secrets).

### Changed

- **Start Menu shortcuts:** Windows Setup installs the Start Menu shortcut under the publisher folder (`HELIX Origin\NH Reader.lnk`) instead of a standalone per-app folder, and cleans up legacy per-app Start Menu shortcuts on upgrade and uninstall.

## [0.6.3] - 2026-12-18

### Fixed

- **Title-bar/public icons refreshed:** the public favicon/PWA set under `src/renderer/public/` was the pre-regeneration mark — re-copied from the current branding kit so the title bar and shortcuts show the new manga-book artwork.
- **MirrorImage final-failure placeholder:** after the last CDN mirror fails, a transparent pixel is swapped in (themed cover background shows through) instead of leaving the broken-image glyph.
- **Bounded quit flush:** pending store writes now settle (max 3s) before exit instead of racing process shutdown; background writers can never hang the quit.
- **Installer first launch:** the single-file setup stub now shows a splash while the one-time payload extraction runs and keeps the extraction cache under `%LOCALAPPDATA%\HELIX-Origin\` instead of `%TEMP%` (survives temp cleanup, so repeat launches stay instant).

## [0.6.2] - 2026-12-18

### Changed

- **Branding icons regenerated (org raster standard):** new purpose-fit manga-reader app icon across the full branding kit (masters, favicons, banners, social cards, platform icon bundles); `build/icons/` refreshed as an exact mirror of `branding/icons/`.

## [0.6.1] - 2026-12-17

### Fixed

- **Cross-OS rule:** bundled 7-Zip binary selection in the archive service now asks the platform adapter (`getPlatform().id`) instead of branching on `process.platform`, per the org standard that OS-specific behavior lives in `src/main/platform/` (caught by the helix-test-lab global gate).
- **Packager sign logline:** the `--sign` step no longer warns "code signing is not wired yet" — it now correctly reports that the app binary is unsigned by design and installer signing runs in the installer step (log-only; no behavior change).

### Changed

- **Release workflow is now notes-only:** it creates the release with template-rendered notes and pre-appended packaging slots; it no longer searches CI packaging artifacts or builds assets in the release flow.
- **Standalone packaging workflow:** `packaging-build.yml` (daily check + manual dispatch with explicit tag) builds Windows/Linux/macOS assets in per-platform matrix legs with stagger slots, attaches them to the latest release, and fills only its own notes slots. Versions and shipped assets are unchanged by this rework.
- **CI is validation-only:** branch/PR CI runs the lab quality gate; the lab test suite never packages or consumes macOS runners (its electron-package profile is retired).
- **macOS x64 packaging fix:** ad-hoc codesigning now seals bare Mach-O helper binaries (e.g. Electron Framework's `app_shim_loader`, unsigned upstream on x64 builds) deepest-first before their frameworks — `codesign` previously rejected the framework with "code object is not signed at all". Packaging caches are also arch-scoped so x64/arm64 legs can never poison each other.

## [0.6.0] - 2026-12-17

### Fixed

- **Installer engine (NSIS plugins, org standard):** LockedList gate — an update or uninstall attempted while NH Reader is running now aborts before any file is touched, with the locking instance named in the install log (previously files could be half-overwritten). WinShell shortcut stamping is wired in and activates automatically when the app sets an explicit runtime AppUserModelId (none today — shortcuts stay unstamped rather than carrying a mismatched ID).
- **Shell standardization (org standard §6):** the floating pill dock is replaced by the full-width bottom bar (53px, 44×36px icon-only buttons, 20px icons — identical to the other HELIX apps); titlebar is now the standard 44px (`$titlebar-height` token) and custom window-control buttons are the standard 38×28px.
- **Archive tools bundled (org standard):** the packager now stages the pinned official 7-Zip 26.06 set (SHA-256-verified, `resources/bin/` + license/provenance) and CBR/CB7 extraction uses it exclusively, with the OS tar as floor — installed-archiver (system 7z/7za/WinRAR) probing removed, so extraction works identically on a bare machine. Nothing is downloaded at runtime.
- **Faster startup:** the vault/session restore (and profile fetch) no longer blocks window creation — the window paints after the store load alone, browsing works anonymously meanwhile, and the signed-in state lands via the existing auth-changed broadcast.
- **Dashboard discovery rails:** Popular (row of five) and Latest (ten) rails under the library panels, using the same bridge calls and client-side filtering as Discover/Browse (settings filters + account blacklist respected, live re-filter on auth change), each linking to its full browse surface.
- **Minimal titlebar (org standard §6):** the titlebar no longer carries a search form or status pills (SFW blur, queue, blacklist count, AdShield, account). Search (including pasted nhentai URLs and `#code` jumps) lives on the Browse destination; toggles and account live in Settings; the queue drawer opens from Library → Downloads. Only the transient Cloudflare warning surfaces in the titlebar now.
- **Modern-XP visual alignment (org standard):** primary buttons adopt the installer's gradient + deep-border + inset-bevel treatment (new `$color-accent-deep` token); the Setup wizard gains the sidebar/content bevel separator, 44px topbar row, and standard 38×28px captions.
- **Modern-XP completion (apps + installer):** the full sunken-bevel/flat-plastic system now covers every element — solid darker content ground, engraved panels/buttons/bar keys (no bubbled raised keys), gloss color-blend on hover/fills, 4px key/input radii, red gloss close key, sunken inputs/progress, soft-filled dock glyphs, Tahoma UI + Trebuchet headings — in the app and the Setup installer alike, per the org palette now locked in helix-standards.
- **Release asset filenames are version-free:** Linux tarball/AppImage/deb (and macOS DMG) no longer embed the version in their filenames — like the Setup exe, the version lives in the tag and release title (internal package metadata still carries it).
- **All-arch releases:** packaging now produces arm64 assets alongside x64 on Windows and Linux (arm64 7-Zip pins where bundled; aarch64 AppImage tooling; `-arm64` Setup suffix on Windows).
- **Downloads is its own destination:** the Library downloads tab graduated to a standalone Downloads page (dock item, `#/downloads` route; the old `#/library?tab=downloads` link redirects there), holding finished downloads and live queue jobs plus the queue drawer trigger. Library keeps Favourites/Account/History/Collections.

## [0.5.0] - 2026-12-16

### Added

- **Linux AppImage:** releases (and CI packaging) now also produce `nh-reader-<version>-x86_64.AppImage` with AppStream metainfo for software-center listings, alongside the `.deb` and tarball.
- **Pre-packaged macOS/Linux releases restored:** the release workflow publishes all three OSes again (Windows installer, macOS DMG, Linux deb/AppImage/tarball), reusing the packaging artifacts CI produced for the release commit instead of packaging twice — no second macOS runner queue at release time.

### Changed

- **Installer:** version text moved from the top bar to the bottom-left of the bottom bar; custom install directory now travels via environment variables so paths with spaces are honored (previously the default location silently won); engine dry-run mode (`HELIX_INSTALL_DRYRUN=1`) exits 0 and mutates nothing; standardized wizard copy mirrors the other HELIX installers.
- **Signing is repo-scoped:** installer builds resolve the code-signing certificate from the repo-local gitignored `signing/` copy (CI uses the org secret) — repo scripts never reference the org root.
- **macOS bundle signing:** ad-hoc re-signing done inside-out per component (the fuses deep re-sign fails on current macOS codesign); DMGs are ad-hoc signed, not notarized.

### Fixed

- **Linux packaging dependency closure:** lockfile `libc` variants (glibc/musl) are now filtered like `os`/`cpu`, so staging no longer tries to copy the musl-only node-av variant on glibc hosts.
- **CI gate:** branch-push CI is validation-only (global/typecheck/lint, path-scoped to scanned files) and packaging runs on tag pushes via the lab's electron-package profile — releases reuse those artifacts by SHA instead of packaging twice; only-if-file step conditions evaluate at run time so producer/consumer step pairs actually run, and the release probe matches tag-push runs (no branch filter).

## [0.4.0] - 2026-12-15

### Added
- **Windows installer (custom Setup):** A single portable `NH-Reader-setup.exe` with a custom XP-fluid wizard UI — beveled top/bottom bars, a full-height sidebar with generated collage art, and a content bevel between them — following the system light/dark appearance. The UI drives an embedded NSIS engine silently (install progress streamed from the engine log), so layout, controls, and transitions are fully owned instead of constrained by a stock wizard. Existing installations are detected from the registry (including legacy NSIS installs) and offered **Update**, **Repair**, and **Uninstall** choices with an optional remove-all-files-and-data toggle; settings, library, and downloads are preserved across update, repair, and uninstall unless that toggle is selected. The installer is produced by the app's own build pipeline (`npm run package`: app payload → NSIS engine → installer UI → single-file exe), with silent-mode passthrough for scripted installs.
- **Deep links:** Opt-in `nhreader://` registration (Windows/Linux via second-instance/cold-start arguments, macOS via `open-url`) from Settings, plus pasted `nhentai.net/g|tag|search` URLs handled in global search and `#code` gallery jumps.
- **Random quick-action:** On Dashboard/Discover/Browse — opens the picked gallery directly in the reader, respecting filters and blacklist.
- **Download queue drawer:** Live jobs with progress/speed, retry countdowns, clear-finished, and queue preset controls, from the title bar and Library downloads.
- **Colour schemes:** Persisted dark/light/system appearance (Settings → Appearance) over CSS custom-property tokens, replacing the fixed dark palette.
- **Production logging (opt-in):** Separate dev/production log levels (`error|warn|info|debug|null`) with a Settings Debug toggle for the running mode; production is silent by default. Logs land in the per-OS logs directory.
- **Title-bar status pills:** Account status, effective blacklist count (click through to Settings), and AdShield state, visible at a glance.
- **Gallery completion:** Local + account favourite toggles, collections picker with inline create-and-add, pages preview, related galleries, explicit CBZ/Folder downloads with live status, and continue-at-page labels from reading history.
- **Library completion:** Local favourites, account favourites tab, history with resume-at-page, collection contents (open/remove/move/export/import), and a downloads tab — one Library destination filtering internally.
- **Resolution/DPI support:** Electron DIP sizing, fluid rem-based layout, and work-area-clamped window geometry before first paint; icons are proper sized SVGs (Lucide) throughout, with the branding kit wired for app/window/exe surfaces (pure-JS `resedit` exe stamping replacing `rcedit`, macOS bundle icon + URL scheme, favicons).

### Changed
- **Shell rebuilt:** Top bar plus icon-only bottom dock (Dashboard/Discover/Search/Library/Settings; titles in tooltips/`aria-label`s), Back with per-route scroll restoration, global search, per-OS window controls, PIN lock overlay, error boundary, and a full-bleed reader. Filters, Blacklist, and the Download Queue are Settings-managed child windows, not routes or dock destinations.
- **Filters/blacklist split:** Tag chips cycle off → filter → block → off; blacklisted tags are greyed out and unselectable as filters until removed. The account blacklist is separate from local filter blocks — binary toggle, local until the explicit global two-way sync (which pushes/pulls blacklist diffs and union-merges favourites both ways without propagating removals; filter blocks never sync).
- **Feeds:** Discover Popular is pinned to one row of five, Discover Latest shows two rows of seven without pagination, and Browse is a fixed seven-across × three rows — all backfilled from following server pages so grids never show short rows (Browse targets exactly 21 visible items). Covers use the native nhentai thumbnail ratio (250/353).
- **Dashboard:** Purpose-sized panels with fixed minimum slot heights and designed empty states (icon + note) instead of collapsed widgets; account status lives in the title-bar pill.
- **Hardening:** Deny-all web permissions, navigation policy, AdShield-aware external link opening, boss-key window hide/show synced with the lock overlay, and crash/load diagnostics in the main process.
- **Branding:** App title is “NH Reader” and the User-Agent derives from app name/version.

- **macOS/Linux packaging (source builds):** DMG (app bundle + Applications symlink) on macOS; `.deb` (payload under `/opt/nh-reader`, desktop entry, hicolor icons) and a portable tarball on Linux are produced by the same pipeline on the target OS, but are no longer published as pre-packaged release downloads (see Removed) — macOS/Linux users package their own builds.
- **Documentation site:** Obsidian-theme portal at nh-reader.helix-origin.club (user guide + developer build/packaging docs), deployed via GitHub Pages.
- **Automated release notes:** the release workflow renders the GitHub release body from this changelog section (org release-notes template) instead of generated notes.

### Removed
- **Pre-packaged macOS/Linux release builds:** dropped going forward — releases publish Windows only. macOS/Linux users build from source with the release packaging scripts (`scripts/release/`).
- **Interim Inno Setup installer:** Superseded by the custom Setup + NSIS engine above before any public release shipped on it; no user-facing Inno installs exist to migrate.
- **In-repo test suite:** The per-repo Vitest suite and its lanes were removed; verification is typecheck + lint + a clean build.
- **Hidden-by-filters banner/counts** in feeds (replaced by the title-bar blacklist pill) and the old Filters route/dock destinations.

## [0.3.0] - 2026-12-12

### Added
- **Dashboard (new home page):** Stat cards for local favourites, collections, reading history, offline downloads (with total size), AdShield blocks, and API cache entries/size; panels for Continue Reading (with page progress and resume), active/recent downloads, and recent favourites. The app now opens on the dashboard; Discover remains one click away in the sidebar, and the brand button returns home.
- **Back Navigation Restoration:** Opening a gallery/reader and pressing Back now returns to the exact Discover/Search/Library page, sort, and scroll position the user left, instead of resetting to page 1. Each history entry carries its own UI state.
- **Two-Tier API Cache:** Parsed gallery lists, details, related galleries, comments, tags, autocomplete, account favourites, and CDN config are cached in memory and persisted to disk (`PersistentCache` under the standard `Cache` directory, per-resource memory/disk TTLs, LRU eviction, debounced atomic writes, keyed by user scope for account-dependent data), with in-flight deduplication. The CDN mirror config now also survives restarts.

### Changed
- Gallery detail cache entries are now scoped to the signed-in user (favourite state differs per account), and favourite/blacklist toggles invalidate the affected entries.

## [0.2.1] - 2026-12-11

### Changed
- Standardized the master logo border to the org-wide frame (rounded rect inset 40, radius 220, 28px gradient stroke @1024) via the new `scripts/assets/standardize-master-border.mjs`, and regenerated all icons: Electron app icons (ico/icns/png), branding PNG sizes/ICOs, public web icons, and mdBook favicons. `generate-icons.mjs` now also syncs the branding kit so it cannot drift from the app icons.
- Regenerated all social cards (GitHub, OpenGraph, X/Twitter) and platform banners as **brand-only assets** with no UI screenshots or version numbers, via new per-repo `assets::social`/`assets::banners` generators.

### Removed
- Deleted the outdated Discover UI preview screenshots (`docs/images/preview-discover-*.jpg`) and their references in `README.md` and `docs/index.md`. Social images no longer embed preview screenshots.

## [0.2.0] - 2026-12-09

### Added

- Windows NSIS existing-installation detection (`build/installer/installer.nsh`) presenting **Update**, **Repair / Reinstall**, and **Uninstall** options while preserving favorites, offline downloads, configuration, and saved data in AppData.
- Dedicated per-OS release runner scripts (`scripts/release/package-win.bat`, `package-win.ps1`, `package-mac.sh`, `package-linux.sh`, and `_runner.mjs`) with an inline progress bar and timestamped file logging under `logs/`.

## [0.1.0] - 2026-12-09

### Added

- Modular Electron + React + TypeScript + Modular SCSS desktop architecture for **Windows**, **macOS**, and **Linux** (`shared/`, `electron/`, `src/`, `scripts/`).
- Native **nhentai API v2** client (`GET /api/v2/cdn`, `/galleries`, `/galleries/popular`, `/galleries/random`, `/galleries/tagged`, `/search`, `/galleries/{id}`, `/related`, `/comments`, `/tags/search`) with live CDN mirror failover (`i1..i4` / `t1..t4`), official `User-Agent` header, and `429` backoff.
- **Two-Layer True Hard-Filtering Engine**: shapes server-side `/api/v2/search` queries AND completely removes galleries matching synced nhentai Account Blacklist IDs, local excluded tags, `blacklisted: true`, required language, min/max page bounds, or muted keywords from every grid (instead of greying them out).
- **nhentai Account & Cloudflare Support**: Official Personal API Key login (`Authorization: Key ...`, OS-encrypted via `safeStorage`), bidirectional Favorites & Account Blacklist sync, and sanctioned In-App Cloudflare Verification window.
- **AdShield**: `@ghostery/adblocker-electron` (EasyList + EasyPrivacy) + hard blocks on nhentai first-party `/api/v2/zones*` ad/popunder endpoints and adult popunder networks.
- **Dedicated Doujin Reader**: Single Page, Double-Page Spread, and Vertical Webtoon Strip modes, RTL/LTR toggle, Fit Height/Width/Original zoom, keyboard & click navigation, N-page lookahead preloader, page scrubber, automatic Reading History resume, and direct **offline `.cbz` streaming reader** (reads `.cbz` archives without extracting via `nh-local://cbz/`).
- **Named Filter Profiles**: Save, switch, update, rename, and delete custom Hard-Filter presets.
- **Custom Collections Manager**: Create, rename, delete, drag-and-drop reorder/copy galleries across collections, quick-add from Gallery Detail, and export/import collections as JSON.
- **Offline Downloader & Queue Drawer**: Zero-dependency STORE-mode `.cbz` comic archive builder (background `worker_threads`) and extracted folder downloader with managed concurrent queue drawer, live bandwidth throttling (`KB/s`), and exponential-backoff automatic retry scheduling.
- **Hand-Rolled i18n Localization**: Zero-dependency typed i18n engine supporting all 12 languages present on `nhentai.net` (`en`, `ja`, `zh-CN`, `zh-TW`, `uk`, `ar`, `he`, `tr`, `cs`, `el`, `ro`, `km`) including automatic RTL UI mirroring for Arabic and Hebrew.
- **Privacy Suite**: SFW Cover Blur, Global Boss Key shortcut, and PBKDF2-salted Launch PIN Lock.
- Complete `.github/branding/` kit, automated unit tests (`tests/core.test.mjs`), CI/Release/Cleanup/Pages GitHub Actions workflows, and modular mdBook documentation (`nh-reader.helix-origin.club`).

### Fixed

- CLI flag parser (`scripts/_common.mjs`) now supports space-separated `--signing-env <path>`, `--signing-env=<path>`, and `npm_config_signing_env` fallback for local signed Windows packaging.

[Unreleased]: https://github.com/HELIX-Origin-Dev/NH-Reader/compare/v0.4.0...HEAD [0.4.0]: https://github.com/HELIX-Origin-Dev/NH-Reader/compare/v0.3.0...v0.4.0 [0.3.0]: https://github.com/HELIX-Origin-Dev/NH-Reader/compare/v0.2.1...v0.3.0 [0.2.1]: https://github.com/HELIX-Origin-Dev/NH-Reader/compare/v0.2.0...v0.2.1 [0.2.0]: https://github.com/HELIX-Origin-Dev/NH-Reader/compare/v0.1.0...v0.2.0 [0.1.0]: https://github.com/HELIX-Origin-Dev/NH-Reader/releases/tag/v0.1.0

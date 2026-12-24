---
title: "Security & CI/Release"
description: "Capability scoping, signing, and GitHub Actions workflows"
slug: "developer/security-and-ci-release"
category: "Developer"
weight: 11
---

# Cross-OS Security, Signing & Release CI

## Security model

- **Capability scoping:** IPC is granted only to the local frontend (`src-tauri/capabilities/default.json`) — nhentai HTTP hosts, HOME/APPDATA filesystem roots, window/global-shortcut/opener, and the template store commands. Wrapped remote content never receives Tauri IPC/SQLite capability.
- **Native webviews only:** stock platform user agents (WebView2/WKWebView/WebKitGTK), no UA spoofing, no hidden-browser extraction, no CDP/screencast driving, no system-browser cookie extraction. External URLs never open in the system browser for app flows; sign-in helpers use in-app child windows.
- **Credentials:** the API key/account credentials live in the OS-backed secure store (SQLite secure slots), never plaintext config/logs. A failed login never clobbers a previously stored credential.
- **Downloads:** streamed to `.part` files with size verification; HTML error pages are rejected instead of saved as archives.

## Signing

- **macOS:** ad-hoc signing (`signingIdentity: "-"`) — unsigned arm64 binaries will not launch, ad-hoc satisfies the loader without a paid certificate.
- **iOS:** ad-hoc/no-sign builds (`tauri ios build --no-sign`) packaged as unsigned IPAs for external resigning (AltStore/SideStore-class tools) with the user's own Apple ID.
- **Windows:** code signing only when the org certificate secrets are present (Authenticode verified in-workflow); otherwise artifacts ship unsigned.
- **Android:** always signed (keystore secrets when set, otherwise the standard must-sign fallback in the Tauri Android flow).

## Workflows

- **CI (`ci.yml`):** thin trigger into the org lab gate (`helix-test-lab` `test-matrix.yml`, `tauri` profile: install, audit, typecheck, frontend build on Windows + Linux). Validation only — packaging never happens in CI.
- **Release (`release.yml`):** publish-first — creates the GitHub release with template notes rendered from `CHANGELOG.md`, then a single lab Test Matrix call (the org lab's reusable `test-matrix.yml` in `skip_tests` release mode) builds only the platforms/arches missing from the release — one runner per platform, cross-building just its needed arches with warnings as errors — and per-platform attach jobs stage canonical asset names from the lab artifacts (Windows NSIS+MSI, Linux deb/AppImage/rpm, macOS DMG, Android APK+AAB, iOS ad-hoc IPA; x64 + arm64 desktop), each filling only its own notes slots and recomputing `SHA256SUMS`. A leg that fails or never gets a runner leaves its arch slot showing the manual build command, and the hourly scan backfills it. Re-running is idempotent and cannot mangle filled slots.
- **Release scan (`release-scan.yml`):** hourly schedule-only backup that runs the same lab build + attach flow for whatever arches are still missing from the latest release.
- **Pages (`pages.yml`):** builds this portal (`portal/scripts/build-pages.mjs`) and deploys to GitHub Pages at `nh-reader.helix-origin.club`.
- **Dependabot:** patch-only auto-merge with a linked tracking issue per PR; minor/major PRs stay open for manual review; merges to main trigger patch release automation. All actions run on supported LTS runtimes only.

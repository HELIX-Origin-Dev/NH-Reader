---
title: "Troubleshooting & FAQ"
description: "Common issues and fixes"
slug: "user/troubleshooting"
category: "User"
weight: 6
---

# Troubleshooting & FAQ

## Covers stay blurred after signing in

The blur is the signed-out lock. Sign in at **Settings → Account** (top of Settings) with a complete date of birth entered — the Sign-in button stays disabled until the DOB is complete and 18+. If you signed in before entering a DOB, add it in the same card and re-authenticate.

## A download failed or stalled

Open the job on the **Downloads** page: **Retry** restarts failed and cancelled jobs. If manual per-page downloading keeps failing (mirror trouble), the official bulk endpoint takes over automatically on the next attempt. Check your connection and free disk space first — downloads verify expected size and reject non-archive error pages instead of saving them.

## Items are missing from Browse

A hard filter or blacklist entry is probably hiding them. Settings → Filters shows the active rules and filter profiles; hidden counts are reported on the feeds. Removing the rule/profile restores the items immediately.

## The grid looks wrong after resizing or on a new display

Grids measure the actual rendered width on every resize and paginate to complete rows. If a webview restart left stale layout state, restarting the app re-measures cleanly. Very narrow windows (< 640px) intentionally switch to the compact mobile layout.

## Light mode is too bright

Light surfaces are dimmed ~10% toward the text color by design (stock OS light backgrounds are full-bright white). If you run a custom OS theme/high-contrast mode, the app follows those system colors instead — the dim is a mix of your system anchors, never a fixed color.

## iOS: the IPA won't install

The iOS package is unsigned (ad-hoc style) and must be resigned before iOS accepts it. Use AltStore, SideStore, or a similar resigning tool with your own Apple ID, then install through that tool.

## Where are my files?

Settings, library, and caches live in the app's on-device SQLite store under your OS user data directory (per-user install) or next to the executable (portable mode). Downloaded galleries are real `.cbz` files in your configured download folder.

## Still stuck?

Reset the cache from **Settings → Privacy → Refresh cache** (marks entries stale and forces clean revalidation; it also signs you out, so sign in again afterwards), or reporting details via [GitHub Issues](https://github.com/HELIX-Origin-Dev/NH-Reader/issues).

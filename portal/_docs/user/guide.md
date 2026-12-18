---
title: "User Guide"
description: "NH Reader tour: dashboard, discover and browse grids, gallery actions, reader modes, library, filters and blacklist sync, download queue, and privacy settings."
slug: "user/guide"
category: "User"
weight: 2
---

## Navigation

NH Reader opens on the **Dashboard**. The full-width bottom dock is icon-only (hover for tooltips) with six destinations: **Dashboard, Discover, Search, Library, Downloads, Settings**. The minimal top bar holds the brand button, Back, and window controls (plus a transient Cloudflare verification prompt when needed) — search, account, downloads, and privacy toggles live on their owning pages. Pressing **Back** returns to the exact page, filter, and scroll position you left.

## Dashboard

Stat cards summarize your local favourites, collections, reading history, offline downloads (with total size), AdShield blocks, and API cache. Panels surface **Continue Reading** (with page progress and resume), active/recent downloads, recent favourites, and collections. Empty panels keep their designed size with an icon and a short encouragement instead of collapsing.

## Discover & Browse

- **Discover → Popular** shows one pinned row of five; **Latest** shows two rows of seven with no pagination.
- **Browse** (and Search/Tag pages) is a fixed seven-across × up to four-row grid (at most 28 items per page on desktop), paged cleanly through the catalog with cursor tracking so page turns never duplicate or skip galleries.
- Every grid backfills across a bounded batch of server pages (`maxServerPages = 6`) and aligns partial bottom rows into the next page cursor when more pages remain, so grids stay full without hitting upstream rate limits.
- **Random** (Dashboard/Discover/Browse) opens a random pick directly in the reader, respecting your filters and blacklist.
- Covers use the native nhentai thumbnail shape; SFW blur can be enabled in Settings.

## Filters & blacklist

Filtering happens twice: the search query is shaped server-side, then every returned gallery is hard-checked client-side. Nothing blocked by your rules ever reaches a grid.

- **Tag chips cycle:** click once to filter (show only), again to block (hide), a third time to clear. Blacklisted tags are greyed out and can't be selected as filters until removed from the blacklist.
- **Local blocks ≠ account blacklist.** Filter blocks stay on this machine and never sync. The account blacklist is managed in the **Blacklist** window (Settings) with a simple on/off toggle per tag; changes are local until you run global two-way sync.
- **Global two-way sync** (Settings → Account) pushes/pulls blacklist changes both ways and union-merges favourites without propagating removals.
- **Filters** (Settings → Filters window) include language, page bounds, muted keywords, hard-hide toggles, and saveable named filter profiles.

## Gallery pages

Open any cover to see details and actions: local and account favourite toggles, a collections picker with inline create-and-add, grouped tags, a pages preview (click through into the reader), related galleries, paged comments, and explicit **Download CBZ** / **Download Folder** buttons with live status. If you've read partway before, the button says so and resumes at your page.

## Reader

Three modes — single page, double-page spread, and vertical webtoon strip — with RTL mirroring, fit width/height/original, keyboard control (arrows, `A`/`D`, space, PageUp/PageDown, Home/End, `F` fullscreen, `1/2/3` modes), an in-reader HUD, a bottom scrubber, and page preload. Reading progress is recorded for Library resume. Downloaded galleries open offline through the same reader.

## Library

One destination with internal tabs: **Favourites** (local), **Account favourites** (when signed in), **History** (resume or clear), **Collections** (create/rename/delete; open contents, move items, export/import JSON), and **Downloads** (read offline, open folder, cancel/retry, remove).

## Downloads

The **Downloads** destination in the bottom dock (and the queue drawer opened from Library / Settings) shows live jobs with progress, speed, retry countdowns, and clear-finished, plus queue presets. Downloads build real `.cbz` archives off the UI thread, with mirror fallthrough and exponential-backoff retries.

## Settings & privacy

- **Account:** nhentai API-key sign-in/out, get-key page, global two-way sync, Cloudflare verification.
- **Reader/Downloads:** mode, direction, fit, background, preload count; download format/folder and queue tuning.
- **Privacy:** SFW cover blur, **AdShield** on/off with live status, boss key (hide/show all windows, synced with the lock overlay), launch PIN lock, and deep-link opt-in.
- **Appearance:** dark/light/system follows your OS when set to system.

AdShield blocks ad/popunder requests at the session level; live block counts appear on the Dashboard and in Settings → Privacy.

## Deep links (opt-in)

Enable **Deep links** in Settings to register `nhreader://` URLs (gallery/tag/search). Pasting an `nhentai.net/g/…`, `/tag/…`, or search URL into global search also opens it directly — no registration needed for pasted links.

---
title: "Browsing & Filters"
description: "Discover, Browse, search, sorting, hard filters, and blacklist"
slug: "user/browsing-and-filters"
category: "User"
weight: 2
---

# Browsing & Filters

The bottom dock has five destinations: **Dashboard**, **Discover**, **Library**, **Downloads**, and **Settings**. Discover carries three sub-tabs:

- **Discover** — the latest uploads grid (one dynamic page, refreshed in place).
- **Newest** — paged latest browsing (the same feed, with Prev/Next pagination in the bottom bar).
- **Search & Browse** — full-text search plus tag browsing, with sort controls (date, popularity, name) and language filters.

Every grid sizes itself to your window: columns derive from the actual rendered width, pages hold complete rows (four rows per page, capped for very wide displays), and resizing the window reflows everything live — phones, snapped windows, and 4K alike.

---

## Search & tag suggestions

The search box offers inline ghost-text completions from nhentai's own tag search: keep typing to refine, press **Tab** (or tap the ghost suffix on touch) to accept a suggestion, arrow keys cycle candidates, **Enter** searches. Pasted nhentai gallery/tag URLs in the search field resolve in-app.

## Hard filters (Settings → Filters)

Filters are evaluated in the feed engine before anything renders — filtered-out items never appear (they are hidden, not greyed):

- **Rules** — include/exclude rules per field (tags by type, language, title/artist matching), built from the bundled complete tag catalogue.
- **Tag browser** — browse every supported tag by type and toggle its state directly: neutral (shown), filter (required/+), blacklist (excluded/−).
- **Filter profiles** — save named filter sets and switch between them.

Filtered-out counts are reported on the affected feeds so you can see when a filter is hiding results.

## Blacklist (Settings → Blacklist)

One catalogue page: search with the same ghost-autocomplete field, and toggle tags in or out of your account blacklist. The top tab shows your current blacklist; the browse tab is the full tag catalogue in blacklist mode. Blacklist changes sync with your nhentai account.

## Random

The dice/Random action on Dashboard and Browse jumps straight to a random gallery (fetched by id from nhentai's random endpoint, then opened on its gallery page).

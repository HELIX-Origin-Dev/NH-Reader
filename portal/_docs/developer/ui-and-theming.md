---
title: "UI & Theming"
description: "System-derived palette, global padding, dynamic grids, and layout standards"
slug: "developer/ui-and-theming"
category: "Developer"
weight: 10
---

# UI Architecture & Modular SCSS

## System-derived palette (no hardcoded colors)

All colors come from the platform at runtime (`src/renderer/styles/_tokens.scss`):

- Base anchors are CSS system keywords — `Canvas`, `CanvasText`, `AccentColor`, `LinkText`, `AccentColorText` — with every surface/text/border/accent shade derived via `color-mix()`.
- Light mode is dimmed ~10% (Canvas mixed toward CanvasText) because stock OS light backgrounds are full-bright white; text stays pure `CanvasText` for contrast.
- Windows additionally overrides anchors inline from WinRT `UISettings` (accent + background/foreground) read through Rust commands; Android/iOS rely on the webviews' `AccentColor` keyword.
- Per-platform blocks carry only radii, button heights, and each OS's own semantic colors. Fonts are `system-ui` / `ui-monospace` generics only.

## Global padding & spacing tokens

Element interiors take padding from the single global definition — the `.pad` utility in `global.scss` (`$space-2` on the 4px spacing-token scale) — and buttons from the uniform token spec (`--btn-h/--btn-px/--btn-fs`, per-platform heights). No per-module padding inventions and no `padding: 0` size hacks: containers inset contents via global padding/gaps, rows wrap instead of clipping, and nothing rides another element's edge. Icon-only buttons are plain token buttons carrying a glyph (content box = glyph box at token padding), never resized by overriding padding.

## Dynamic grids & pagination

Every card grid sizes from the actual rendered width: CSS `repeat(auto-fill, minmax(min(X, 100%), 1fr))` (the `min(…, 100%)` guard prevents narrow-window overflow) paired with the `useGridColumns` hook (cols × 4 rows, clamped to 1–16 cols / 64 items per page) wherever items are sliced or paged. Any list exceeding one dynamic page paginates into the bottom bar's right slot (back button left, dock centered, pagination right — side slots always present in equal flex shares so the dock never drifts). Discover is the deliberate exception: a single dynamic page, no pagination controls.

## Layout standards

- **Bottom bar:** single-row footer — back (left, only when back-history exists), dock nav (centered), pagination slot (right, portaled from the active page; empty slot collapses visually but keeps its flex share).
- **Dashboard:** purpose-designed widgets only (cycling hero, stats row, Continue Reading carousel, favourites wall beside a stacked Downloads/Collections sidebar, Read Later strip, Latest rail) — never generic equal-card grids, never 2×2 layouts.
- **Settings:** login/account card first, full-width; remaining cards in a height-balanced two-column masonry whose column bottoms land flush.
- **Glyphs:** Lucide icons in the dock's soft-filled treatment (`fill: currentColor`, 0.18 fill-opacity) for nav/action glyphs; thin-stroke elsewhere only where the dock treatment doesn't apply.
- **Buttons:** standardized per type from the shared tokens (32px desktop / 40px Android / 34px iOS heights); same-type buttons never carry one-off sizes.

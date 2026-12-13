---
title: "Doujin Reader & Shortcuts"
description: "NH Reader provides a distraction-free, full-window reader tailored for manga and doujinshi:"
slug: "user/reader-guide"
category: "User"
weight: 3
---

NH Reader provides a distraction-free, full-window reader tailored for manga and doujinshi:

## Reading Modes

| Mode | Shortcut | Best For |
| --- | --- | --- |
| **Single Page** | `1` | Classic page-by-page viewing with Fit Height / Fit Width / Original zoom |
| **Double-Page Spread** | `2` | Wide monitors and two-page spreads (respects RTL manga order) |
| **Vertical Webtoon Strip** | `3` | Continuous vertical scrolling |

```mermaid
flowchart LR
    Open["Open gallery<br/>in reader"] --> Mode{"Reading mode<br/>(keys 1 / 2 / 3)"}
    Mode --> Page["Page by page<br/>(RTL-aware navigation)"]
    Page --> Preload["Preload next N pages<br/>in the background"]
    Preload --> Fail{"CDN page<br/>error?"}
    Fail -->|yes| Rotate["Rotate i1..i4.nhentai.net<br/>mirror automatically"]
    Rotate --> Page
    Fail -->|no| Page
    Page -->|every turn| Save["Save position<br/>to Reading History"]
```

## Keyboard & Mouse Controls

- **Next / Previous Page:** `ArrowRight` / `ArrowLeft`, `D` / `A`, `Space`, or click left/right half of the page (automatically inverted in **RTL Manga** mode).
- **Fullscreen:** `F`
- **Exit Reader:** `Esc`
- **Smart Preloading & CDN Failover:** Automatically prefetches the next `N` pages ahead and rotates seamlessly across `i1..i4.nhentai.net` mirrors on error.
- **Auto-Resume:** Every page turn is saved locally to Reading History so you can pick up right where you left off.

> [!TIP]
> In **RTL Manga** mode the click halves and arrow keys invert automatically, and Double-Page Spread respects manga reading order — you never have to remap controls when you switch direction.

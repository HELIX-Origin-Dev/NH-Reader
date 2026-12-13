---
title: "Hard Filters & Tag Blacklist"
description: "Unlike the nhentai website—which only greys out blacklisted galleries while leaving them scattered across every page— NH Reader applies a Two-Layer Hard-Filter Engine:"
slug: "user/hard-filters"
category: "User"
weight: 2
---

Unlike the nhentai website—which only greys out blacklisted galleries while leaving them scattered across every page—**NH Reader** applies a **Two-Layer Hard-Filter Engine**:

```mermaid
flowchart LR
    Q["User Search + Filters"] --> S["Server Query Shaping (-tag, language, pages)"]
    S --> API["nhentai API v2"]
    API --> C["Client Hard-Hide Filter"]
    C -- "Matches Blacklist / Language / Pages / Keyword" --> H["Completely Removed (Hidden Counter)"]
    C -- "Clean" --> G["Rendered in Clean Grid"]
```

## Capabilities

- **One-Click Exclusion Anywhere:** Click the `-` button on any tag pill inside a Gallery Detail page to immediately hard-exclude it across the entire app.
- **Bidirectional Account Blacklist Sync:** When signed in, enable **Include Synced nhentai Account Blacklist** and click **Sync Account Blacklist Now** to pull and push tag exclusions via `/api/v2/blacklist`.
- **Additional Local Rules:** Restrict by **Required Language** (English, Japanese, Chinese), **Min / Max Page Count**, and **Muted Title Keywords**—all working even without an account.
- **Named Filter Profiles:** Save multiple filter presets in **Filters & Blacklist** and switch, update, rename, or delete them with a single click.

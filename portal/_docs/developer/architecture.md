---
title: "Architecture & API v2"
description: "NH Reader uses a modular three-layer Electron architecture sharing types, CDN resolution, and hard-filtering logic under shared/."
slug: "developer/architecture"
category: "Developer"
weight: 6
---

NH Reader uses a modular three-layer Electron architecture sharing types, CDN resolution, and hard-filtering logic under `shared/`.

```mermaid
flowchart LR
    UI["React + Modular SCSS (src/)"] -- "window.nh (contextBridge)" --> Main["Electron Main (electron/main.ts)"]
    Main --> Client["NhentaiClient (API v2)"]
    Client --> Cache["PersistentCache (memory + disk)"]
    Main --> Auth["AuthService (safeStorage + persist:nhentai)"]
    Main --> AdShield["AdShieldService (EasyList + /api/v2/zones*)"]
    Main --> DL["DownloadService + CbzWriter"]
    Main --> Store["LocalStore (AppData JSON)"]
    UI --> Shared["shared/ (types, cdn, filterEngine, ipc)"]
    Main --> Shared
```

## API v2 & CDN Discipline

- Fetches live mirror arrays from `GET /api/v2/cdn` (`i1..i4.nhentai.net` and `t1..t4.nhentai.net`).
- Always uses the exact relative `path` / `thumbnail` strings returned by API v2 (preserving transcoded paths such as `cover.webp.webp` and `2t.webp.webp`).
- Sends the official descriptive `User-Agent: NH-Reader/0.1.0 (https://nh-reader.helix-origin.club/)` and backs off cleanly on HTTP `429`.

## Request lifecycle

```mermaid
sequenceDiagram
    participant UI as React UI (src/)
    participant M as Electron Main
    participant C as NhentaiClient
    participant Cache as PersistentCache
    participant API as nhentai API v2
    UI->>M: window.nh bridge call (params)
    M->>C: typed request (shared/ types)
    C->>Cache: lookup by request params (+ user scope)
    alt cache hit (memory/disk TTL)
        Cache-->>C: parsed result
    else miss
        C->>API: GET with Authorization: Key … (if signed in)
        API-->>C: JSON + live CDN mirror array
        C->>Cache: store (LRU, debounced atomic writes)
    end
    C-->>M: filtered result (filterEngine applied)
    M-->>UI: render-ready data
```

## Two-Tier API Cache & Navigation State

- `PersistentCache` (`electron/services/apiCache.ts`) stores parsed API results in memory and on disk under the standard `Cache` directory, with separate memory/disk TTLs per resource (lists churn fast; gallery detail/tags persist for a day), LRU eviction, and debounced atomic writes. `NhentaiClient` keys entries by request parameters, scopes account-dependent entries (gallery favourite state, favourites, blacklist) to the signed-in user, dedupes in-flight requests, and clears affected entries on favourite/blacklist mutations and auth changes. The CDN mirror config is persisted as well.
- Renderer history entries each carry their own view state (page, sort, scroll) keyed by a stable entry id restored on Back, so returning from a gallery/reader lands on the same list position.

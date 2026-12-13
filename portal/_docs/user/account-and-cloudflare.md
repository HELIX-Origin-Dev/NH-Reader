---
title: "Account Login, Sync & Cloudflare"
description: "NH Reader uses nhentai.net's official API v2 Personal API Key authentication ( Authorization: Key <your key ):"
slug: "user/account-and-cloudflare"
category: "User"
weight: 4
---

## Personal API Key Sign-In

NH Reader uses nhentai.net's official API v2 **Personal API Key** authentication (`Authorization: Key <your_key>`):

1. Open **Settings** in NH Reader and click **Get API Key on nhentai.net** (opens `https://nhentai.net/user/settings#apikeys` in your default browser).
2. Generate a Personal API Key in your nhentai account settings.
3. Paste the key into **Settings -> Connect API Key**.

Your API key is encrypted at rest using your operating system's native credential vault via Electron `safeStorage` (`DPAPI` on Windows, Keychain on macOS, `libsecret` on Linux).

```mermaid
sequenceDiagram
    participant U as User
    participant S as Settings (NH Reader)
    participant B as Browser (nhentai.net)
    participant K as OS vault (safeStorage)
    U->>S: Click "Get API Key on nhentai.net"
    S->>B: Open /user/settings#apikeys
    U->>B: Generate Personal API Key
    U->>S: Paste key into Connect API Key
    S->>K: Encrypt + store (DPAPI / Keychain / libsecret)
    S-->>U: Connected — Authorization: Key … on API calls
    Note over U,S: Optional: blacklist sync via /api/v2/blacklist
```

> [!WARNING]
> Treat the Personal API Key like a password: anyone holding it can act as your account via API v2. NH Reader never sends it anywhere except nhentai API requests, and stores it only in your OS credential vault — but don't paste it into screenshots, issues, or chat.

## Sync scope

| Data | Syncs when signed in | Notes |
| --- | --- | --- |
| Favorites | Yes | Via official API v2 account endpoints |
| Blacklist (tag exclusions) | Yes, bidirectional | Enable **Include Synced nhentai Account Blacklist**, then **Sync Account Blacklist Now** (see [Hard Filters](/user/hard-filters/)) |
| Reading history, downloads, collections | No — local only | Stored in the per-OS app folders (see [Getting Started](/user/getting-started/)) |

## Cloudflare Verification

NH Reader shares a persistent Electron session partition (`persist:nhentai`) across all API and CDN traffic. If Cloudflare ever presents an interactive challenge (`403`/`503` + `cf-mitigated`), a **Verify Cloudflare** banner appears in the top bar—click it to complete the check once inside the app and resume browsing automatically.

```mermaid
flowchart LR
    Req["API / CDN request<br/>(persist:nhentai session)"] --> Resp{"403/503 with<br/>cf-mitigated?"}
    Resp -->|no| OK["Response proceeds normally"]
    Resp -->|yes| Banner["Verify Cloudflare banner<br/>in top bar"]
    Banner --> Click["User clicks banner<br/>completes check in-app"]
    Click --> Retry["Session verified<br/>browsing resumes"]
```

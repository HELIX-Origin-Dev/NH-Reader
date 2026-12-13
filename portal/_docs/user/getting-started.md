---
title: "Getting Started"
description: "Supported platforms (Windows, macOS, Linux), quick navigation basics, and where NH Reader stores config, vault, and offline downloads on each OS."
slug: "user/getting-started"
category: "User"
weight: 1
---

## Supported Platforms

- **Windows** (x64 — NSIS Installer & Portable `.exe`)
- **macOS** (12.0+ — `.dmg` & `.zip`)
- **Linux** (`.AppImage` & `.deb`)

```mermaid
flowchart LR
    Install["Install / launch<br/>(NSIS, DMG/ZIP, AppImage/DEB)"] --> Browse["Browse or search<br/>(keywords, tags, #id)"]
    Browse --> Filter["Hard filters apply<br/>local rules + optional account blacklist"]
    Filter --> Gallery["Open a gallery"]
    Gallery -->|read now| Reader["Reader<br/>(auto-resume)"]
    Gallery -->|save for later| Offline["Download CBZ / folder<br/>to offline library"]
    Browse -.->|optional| Account["Connect API key<br/>in Settings"]
```

> [!NOTE]
> Everything (config, encrypted vault, downloads) lives in per-OS app folders — see the table below. There is no account required to browse or read; sign-in only adds favorites/blacklist sync.

## Quick Navigation

- Use the top search bar to search keywords, tags (`language:english -yaoi`), or jump straight to a gallery by typing its numeric code (`#123456`).
- Toggle **SFW Cover Blur** or check **AdShield** live block stats right from the top bar.
- Open **Settings** to switch the interface language across all 12 `nhentai.net` locales or connect your nhentai account.

## Data Storage Locations

| OS | Config & Vault | Offline Downloads |
| --- | --- | --- |
| Windows | `%APPDATA%\HELIX Origin\NH Reader` | `%LOCALAPPDATA%\HELIX Origin\NH Reader\Downloads` |
| macOS | `~/Library/Application Support/HELIX Origin/NH Reader` | `~/Library/Application Support/HELIX Origin/NH Reader/Downloads` |
| Linux | `~/.config/HELIX Origin/NH Reader` | `~/.local/share/HELIX Origin/NH Reader/Downloads` |

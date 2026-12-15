---
title: "Offline Downloads & Privacy"
description: "From any Gallery Detail page, choose Download CBZ (packs a standard STORE-mode.cbz comic archive in a background worker thread, compatible with every comic reader) or Download"
slug: "user/downloads-and-privacy"
category: "User"
weight: 5
---

## Offline Downloads (CBZ & Folder) & Direct CBZ Streaming

From any Gallery Detail page, choose **Download CBZ** (packs a standard STORE-mode `.cbz` comic archive in a background worker thread, compatible with every comic reader) or **Download Folder** (saves numbered page images plus `metadata.json`).

- **Direct Offline `.cbz` Streaming:** Click **Read Offline** on any downloaded `.cbz` archive (or folder) in **Library → Offline Downloads** or on its Detail page to read directly inside NH Reader without extracting anything to disk.
- **Managed Download Queue Drawer:** Open the **Queue** pill in the top bar to monitor live download progress, adjust **Speed Limit** (bandwidth throttling in KB/s), set max concurrent gallery downloads, configure **Auto-Retries** (exponential backoff), or cancel/retry jobs at any time.

```mermaid
flowchart LR
    Detail["Gallery detail"] --> Choice{"Download CBZ<br/>or Download Folder?"}
    Choice -->|CBZ| Pack["STORE-mode .cbz<br/>background worker thread"]
    Choice -->|Folder| Pages["Numbered page images<br/>+ metadata.json"]
    Pack --> Queue["Managed queue<br/>speed limit, concurrency,<br/>auto-retry with backoff"]
    Pages --> Queue
    Queue --> Library["Library → Offline Downloads"]
    Library -->|Read Offline| Stream["Direct CBZ streaming<br/>no extraction to disk"]
```

## AdShield & Privacy Controls

| Control | What it does |
| --- | --- |
| **AdShield** | EasyList + EasyPrivacy (`@ghostery/adblocker-electron`), hard blocks on nhentai `/api/v2/zones*` first-party ad/popunder routes and adult popunder networks, `setWindowOpenHandler -> deny` |
| **SFW Cover Blur** | One-click blur of all cover/page thumbnails from the top bar |
| **Global Boss Key** | Instantly hide/show the window from anywhere (default `Ctrl+Shift+H` / `Cmd+Shift+H`, customizable) |
| **Launch PIN Lock** | PBKDF2-salted (120,000 iterations, SHA-256) PIN required at startup |

- **AdShield:** Combines EasyList + EasyPrivacy (`@ghostery/adblocker-electron`) with hard blocks on nhentai's first-party `/api/v2/zones*` ad/popunder routes, adult popunder networks, and `setWindowOpenHandler -> deny`.
- **SFW Cover Blur:** Blur all cover and page thumbnails with one click in the top bar.
- **Global Boss Key:** Instantly hide/show the application window from anywhere using a customizable global shortcut (default: `Ctrl+Shift+H` / `Cmd+Shift+H`).
- **Launch PIN Lock:** Protect application startup with a PBKDF2-salted (`120,000` iterations, SHA-256) PIN lock.

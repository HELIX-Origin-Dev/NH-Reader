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

## AdShield & Privacy Controls

- **AdShield:** Combines EasyList + EasyPrivacy (`@ghostery/adblocker-electron`) with hard blocks on nhentai's first-party `/api/v2/zones*` ad/popunder routes, adult popunder networks, and `setWindowOpenHandler -> deny`.
- **SFW Cover Blur:** Blur all cover and page thumbnails with one click in the top bar.
- **Global Boss Key:** Instantly hide/show the application window from anywhere using a customizable global shortcut (default: `Ctrl+Shift+H` / `Cmd+Shift+H`).
- **Launch PIN Lock:** Protect application startup with a PBKDF2-salted (`120,000` iterations, SHA-256) PIN lock.

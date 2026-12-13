---
title: "NH Reader Documentation"
description: "User and developer documentation for NH Reader — desktop doujin reader, hard-filtering catalog browser, account sync, and offline CBZ library for nhentai.net."
permalink: /
layout: docs
book: docs
modal: false
hero:
  eyebrow: HELIX Origin • Documentation
  title: "NH Reader"
  lead: "NH Reader is a flagship desktop application by HELIX Origin for Windows, macOS, and Linux that delivers a clean, distraction-free doujin reading and browsing experience powered by nhentai.net API v2."
  actions:
    - label: "Overview"
      url: //
      style: primary
    - label: GitHub Repository
      url: https://github.com/HELIX-Origin-Dev/nh-reader
---

**NH Reader** is a flagship desktop application by **HELIX Origin** for **Windows**, **macOS**, and **Linux** that delivers a clean, distraction-free doujin reading and browsing experience powered by **nhentai.net API v2**.

> **Live Documentation:** [https://nh-reader.helix-origin.club/](https://nh-reader.helix-origin.club/)  
> **Source Repository:** [HELIX-Origin-Dev/nh-reader](https://github.com/HELIX-Origin-Dev/nh-reader)

---

## Why NH Reader?

- **True Hard-Hide Filtering & Named Profiles:** Completely removes blacklisted and excluded galleries from every grid instead of greying them out, with switchable filter presets.
- **Built-In AdShield:** Blocks both nhentai's first-party `/api/v2/zones*` ad/popunder endpoints and third-party adult ad networks.
- **Official Account & Cloudflare Support:** Sign in via nhentai's official **Personal API Key** (`Authorization: Key ...`, OS-encrypted with `safeStorage`), sync Favorites & Blacklist, and verify Cloudflare sessions seamlessly in-app.
- **Dedicated Doujin Reader & Offline CBZ Streaming:** Single Page, Double Spread, and Webtoon modes with RTL/LTR support, N-page lookahead preloading, auto-resume reading history, and direct `.cbz` playback without extraction.
- **Managed Download Queue & Custom Collections:** Concurrent download throttling (`KB/s`), automatic retry scheduling, drag-and-drop Collections, and JSON backup export/import.
- **Hand-Rolled i18n (12 Locales):** Native localization covering every language taxonomy supported by `nhentai.net`, including RTL layout mirroring for Arabic and Hebrew.

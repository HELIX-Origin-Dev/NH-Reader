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

## Cloudflare Verification

NH Reader shares a persistent Electron session partition (`persist:nhentai`) across all API and CDN traffic. If Cloudflare ever presents an interactive challenge (`403`/`503` + `cf-mitigated`), a **Verify Cloudflare** banner appears in the top bar—click it to complete the check once inside the app and resume browsing automatically.

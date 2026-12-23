---
title: "Privacy & Security"
description: "Age gate, boss key, PIN lock, adblocking, and data locations"
slug: "user/privacy-and-security"
category: "User"
weight: 5
---

# Privacy & Security

## Age/login gate

There is no separate SFW toggle. While signed out, all covers stay blurred (no hover reveal), no local content (favourites, history, downloads, collections) is displayed, and any click outside Settings routes straight to the login section in Settings. Your data is untouched on disk and reappears after sign-in. A date of birth is required to sign in (Settings → Account) and is validated as a complete 18+ date.

## Boss key & PIN lock

- **Boss key** (global shortcut): instantly swaps the app to a boss screen from any state. Remappable in Settings → Accessibility alongside the other keybindings.
- **PIN lock**: optional launch lock — the app opens to a PIN pad and unlocks into your last page.

## Adblocking

A bundled adblock engine (EasyList/EasyPrivacy base plus a curated supplement) runs in the native webview on every platform, so nhentai's own UI zones and popunder networks never load in the first place.

## Where your data lives

Everything is on-device: settings, library, history, API cache, and the secure credential store live in the app's SQLite database under your OS user data directory (or next to the executable in portable mode). Credentials are stored in the OS-backed secure store, never as plaintext config. The only network traffic is to nhentai.net and its image CDNs, plus your optional account sync.

## Keyboard & gamepad

Every action is a registered keybinding (primary keyboard chord + alternate gamepad slot) listed in Settings → Accessibility → Keyboard shortcuts. Ghost-text search fields accept completions with Tab; gamepads (standard mapping) drive the same scoped actions.

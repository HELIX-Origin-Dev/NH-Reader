# Security Policy

## Security Design

NH Reader is a local-first desktop app. Its security posture:

- **Locked-down web platform.** The app runs in Tauri v2's native webview (WebView2 / WKWebView / WebKitGTK) with its stock platform user agent; external URLs never open in the system browser for app flows, downloads resolve in-process with no child windows in the download flow, and the `window.desktop` bridge (`src/bridge/tauriBridge.ts`, over capability-scoped Tauri commands) is the renderer's entire view of the OS. No CDP or hidden-browser surfaces exist.
- **Secrets at rest.** Credentials (account API key/session, privacy PIN) never live in plaintext config, logs, or settings files. Remembered credentials live in the SQLite secure store under the per-user app-data directory — session-only logins are never persisted, and a failed login never clobbers a stored credential.
- **Local-only state.** Library, downloads, and settings live on-device in the per-OS application directories (or the portable folder).
- **Logging is opt-in in production.** Packaged builds are silent unless debug logging is explicitly enabled, so detailed logs are never written to disk by default.

## Supported Versions

Security fixes are applied on `main` and shipped in the next tagged release.

## Reporting a Vulnerability

Please report responsibly:

- Open a **Private Security Advisory** on [GitHub Security Advisories](https://github.com/HELIX-Origin-Dev/nh-reader/security/advisories/new).
- Do not publicly disclose issues before a fix is available.
- Include your OS, NH Reader version, reproduction steps, and expected vs. actual behaviour. If debug logging was enabled, the app log file in the per-OS logs directory is helpful context.

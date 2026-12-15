# Security Policy

## Security Design

NH Reader is a local-first desktop app. Its security posture:

- **Secrets at rest.** The nhentai API key lives in the encrypted local
  vault (OS-backed protection via Electron `safeStorage`), never in
  plaintext config, logs, or settings files. The optional privacy PIN
  is stored only as PBKDF2 salt + derived hash — never the PIN itself.
- **Locked-down web platform.** Both Electron sessions deny all
  permissions by default; navigation is policy-guarded; external links
  open in the system browser only for http(s) and never file: URLs.
- **Network economy.** Catalog data is cached and deduplicated;
  account traffic happens only for explicit user actions or an
  explicit global sync — the app never polls in the background.
- **Local-only state.** Favourites, history, collections, filters and
  downloads live on-device. Filter blocks never leave the machine;
  only the account blacklist/favourites sync, and only on demand.
- **Logging is opt-in in production.** Packaged builds are silent
  unless debug logging is explicitly enabled, so detailed logs are
  never written to disk by default.

## Supported Versions

Security fixes are applied on `main` and shipped in the next tagged
release.

## Reporting a Vulnerability

Please report responsibly:

- Open a **Private Security Advisory** on
  [GitHub Security Advisories](https://github.com/HELIX-Origin-Dev/nh-reader/security/advisories/new).
- Do not publicly disclose issues before a fix is available.
- Include your OS, NH Reader version, reproduction steps, and expected
  vs. actual behaviour. If debug logging was enabled, the log file
  (`logs/main.log` in the app data directory — see Settings) is
  helpful context.

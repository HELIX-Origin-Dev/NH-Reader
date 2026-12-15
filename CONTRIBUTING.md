# Contributing to NH Reader

Thank you for contributing to **NH Reader** by **HELIX Origin**.

## Architecture Guidelines

- Keep business logic modular and shared between Electron Main and Renderer inside `shared/`.
- Use **Modular SCSS** (`*.module.scss`) with shared design tokens in `src/styles/_tokens.scss` and mixins in `src/styles/_mixins.scss`.
- Never hardcode nhentai image/thumbnail CDN subdomains or guess image extensions—always resolve paths using `shared/cdn.ts` and the exact relative `path` returned by `nhentai API v2`.
- Keep all UI strings localized through the hand-rolled i18n dictionary in `src/i18n/` (`en.ts` is the canonical typed key set).
- Maintain Electron security defaults (`contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, strict CSP, `setWindowOpenHandler -> deny`).

## Local Checks

```bash
node scripts/check/typecheck.mjs
node scripts/check/lint.mjs
npm run build
```

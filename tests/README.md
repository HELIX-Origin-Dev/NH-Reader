# Tests — nh-reader

The suite is **modular by function**: every test lives in the lane/area
whose behaviour it verifies, shared machinery lives in `helpers/`, and
there is exactly one entry point — this folder's `run.mjs`.

## Entry point

```sh
node tests/run.mjs                      # unit lane (default)
node tests/run.mjs --lane=unit          # fast lane, no app needed
node tests/run.mjs --lane=lint          # ESLint over src/, tests/, scripts/
node tests/run.mjs --lane=typecheck     # tsc --noEmit, both projects
node tests/run.mjs --lane=scripts       # dry-run contracts for script entry points
node tests/run.mjs --lane=cdp           # real-Electron smoke lane (alias: smoke)
node tests/run.mjs --lane=all            # unit → lint → typecheck → scripts → cdp
node tests/run.mjs --lane=unit route    # positional patterns forward to the lane
node tests/run.mjs --lane=cdp --port=9222
```

`npm test`, `npm run test:unit` and `npm run test:cdp` all route here.
`--dry-run` is honoured by the script lanes: it prints the plan and
executes nothing (the scripts lane *tests* exactly that).

## Layout

```
tests/
├── run.mjs            entry point: lane dispatch (this file's companion)
├── README.md          this document
├── setup.ts           global vitest setup (deliberately minimal)
├── helpers/           shared, reusable machinery — extend these, don't copy
│   ├── electronMock.ts    controllable `electron` module for unit tests
│   ├── fixtures.ts        domain object builders (galleries, tags, filters…)
│   ├── transport.ts       routed fetch stub + fake auth for client tests
│   ├── tempDir.ts         isolated temp dirs with cleanup
│   ├── archiveFakes.ts    fake archiver runners/collections
│   ├── downloadFakes.ts   download-service fakes
│   ├── webRequestFake.ts  fake Electron session for the ad-blocker
│   └── cdp.ts             DevTools-protocol client for the smoke lane
├── unit/              fast lane (vitest.config.mts) — no app, no network
│   ├── main/
│   │   ├── platform.test.ts          per-OS platform adapters
│   │   └── services/                 main-process services, one file each
│   ├── shared/                       isomorphic src/shared modules
│   │   ├── cdn.test.ts               mirror resolution
│   │   └── filterEngine.test.ts      hard-filter engine + chip cycle
│   └── renderer/                     renderer pure logic (route, i18n,
│       ├── route.test.ts             paging, formatting, gallery meta…)
│       ├── i18n.test.ts
│       ├── readerPaging.test.ts
│       ├── galleryMeta.test.ts
│       └── formatBytes.test.ts
├── cdp/               smoke lane (vitest.cdp.config.mts) — real Electron
│   ├── shell.test.ts                 landing, dock, back/scroll, search
│   └── reader.test.ts                modes, fit sizing, webtoon scrolling
└── scripts/
    └── dryrun.test.ts                every script entry honours --dry-run
```

Configs at the repo root: `vitest.config.mts` (unit),
`vitest.cdp.config.mts` (smoke), `vitest.scripts.config.mts` (scripts).
Each lane's `include` is scoped to its folder — adding a lane means
adding a folder, a config, a lane script under `scripts/test/`, and one
entry in `run.mjs`.

## Lanes

| Lane | Runs | Needs | Where |
|---|---|---|---|
| `unit` | Pure/service logic: stores, clients, filter engine, platform adapters, archive code, route/i18n/paging/format helpers, IPC contracts (incl. the preload drift guard) | nothing | Windows + Linux VM (dual gate) |
| `lint` | ESLint (flat config at repo root) over `src/`, `tests/`, `scripts/`; warnings fail | nothing | Windows + Linux VM |
| `typecheck` | `tsc --noEmit` for both TS projects | nothing | Windows + Linux VM |
| `scripts` | Dry-run contracts: spawn each script entry with `--dry-run`, assert exit 0 + plan output; clean's dry-run asserted mutation-free | nothing | Windows + Linux VM |
| `cdp` (`smoke`) | The real app: Vite + Electron (isolated `--user-data-dir` **and** `NH_DATA_ROOT` data root — test lanes never touch the real profile), driving the actual UI — shell navigation/scroll restoration, reader modes/fit, webtoon stability; `--packaged` runs the packaged binary instead | GUI Electron + network (live nhentai feed) | Host only |

The dual-platform rule applies to `unit`, `lint`, `typecheck` and
`scripts`: the same suite runs in the Linux test VM every time it
changes. The CDP lane is a host smoke lane (it needs a display and the
live site); it is not part of CI yet.

## Adding tests

- **New pure logic** (main or shared): unit test next to its siblings —
  `unit/main/services/`, `unit/shared/`, or `unit/renderer/` for
  renderer-side pure modules under `src/renderer/app/`. If logic is
  trapped inside a component, extract it to a pure module first (see
  `app/readerPaging.ts`, `app/galleryMeta.ts`) and test that.
- **New service behaviour**: extend the service's existing file or add
  one named for the service; build inputs from `helpers/fixtures.ts`
  and fakes from `helpers/` — extend a helper rather than hand-rolling
  a new stub per test.
- **UI behaviour** (clicks, layouts, scroll, modes): CDP smoke test in
  `tests/cdp/`, driving the real controls. Prefer structural assertions
  (dataset modes, measured rects, stored settings read back) over
  pixel/screenshot checks. The lane launches with a throwaway profile
  and default settings — do not depend on the developer's profile state.
- **New script entry point**: add its dry-run contract to
  `tests/scripts/dryrun.test.ts`.
- Keep `eslint` clean: the lint lane covers `tests/` too.

Counts drift as suites grow — run the lane and read its summary rather
than trusting numbers written here.

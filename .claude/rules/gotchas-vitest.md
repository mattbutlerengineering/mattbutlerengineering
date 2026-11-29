---
paths:
  - "**/vitest.config.ts"
  - "**/vitest.config.mjs"
  - "packages/config/vitest/**"
---

# Gotchas — Vitest pools and projects

Path-scoped sibling of [gotchas.md](./gotchas.md). Read before changing a `pool`,
`isolate`, `domInclude` or `domPool` setting.

- **`domPool: "vmThreads"` shares one jsdom — and one copy of every externalised dependency — per worker, not per file.** Per-_file_ module isolation survives; the environment and the `node_modules`/workspace-`dist` module graph do not, so a suite that needs a fresh copy of either goes order-dependently red — and a package's per-test failures are a floor, not its blocker (`apps/gen` is still red after #10570 fixed its realm clock). The jsdom saving is real, so the bar is evidence rather than caution: run the package's whole suite twice in default order and twice under `--sequence.shuffle` before enabling it, because one green run proves nothing and an intermittently red `Test` leg costs more than the jsdom it saves. Per-package outcomes and reproducers: #10572 (#10009).
- **`pool: "vmThreads"` also makes `performance.now()` realm-local**, restarting near zero in each VM context, so product code comparing it against a zero-initialised ref fires its guard spuriously (#10566, fixed in #10570).

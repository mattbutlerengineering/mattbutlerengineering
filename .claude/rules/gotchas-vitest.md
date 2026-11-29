---
paths:
  - "**/vitest.config.ts"
  - "packages/config/vitest/**"
---

# Gotchas — Vitest pools and projects

Path-scoped sibling of [gotchas.md](./gotchas.md). Read before changing a `pool`,
`isolate`, `domInclude` or `domPool` setting.

- **`domPool: "vmThreads"` on the react preset's `dom` project shares one jsdom — and one copy of every externalised dependency — per worker, not per file.** Per-_file_ module isolation survives; the environment and the `node_modules`/workspace-`dist` module graph do not, so a suite that needs a fresh copy of either goes order-dependently red. Measured 2026-11-29 at `--maxWorkers=2`: `apps/rialto-web` green 4/4 shuffled (#10566, merged), `apps/marketing` red 5/5 in default order (`src/App.test.tsx` passes alone, fails with the suite), `apps/gen` red 1-in-3 shuffled (`src/contexts/ThemeContext.test.tsx` against rialto's `persistTheme`; reproduce with `--sequence.seed=3`) — **still red after #10570 fixed its realm clock, verified on `main` at `7ed2c35`, so these two causes are separate and fixing the per-test failures does not clear a package**, `apps/hospitality` 25 tests red (`AssertionError` ×15 plus `Cannot redefine property: location`). The jsdom saving is real — −42% to −49% of a package's suite — so the bar is evidence, not caution: before enabling it, run that package's whole suite twice in default order and twice under `--sequence.shuffle`. One green run proves nothing, and an intermittently red `Test` leg costs more than the jsdom it saves (#10009).
- **`pool: "vmThreads"` set for a whole package (not just the `dom` project) also changes `performance.now()`'s origin**, because each VM context starts its own clock near zero: a guard comparing it against a zero-initialised ref fires spuriously (#10566, fixed in #10570).

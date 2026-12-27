---
id: ADR-079
title: Turborepo CI Caching, Task-Level Affected Detection, and Bounded Local Cache Eviction
status: active
date: "2026-12-24"
---

# ADR-079: Turborepo CI Caching, Task-Level Affected Detection, and Bounded Local Cache Eviction

## Context

Our audit of `.github/workflows/*.yml`, local `.turbo/cache` usage, `turbo.json` options, and repository documentation surfaced five operational gaps:

1. **CI `.turbo/cache` key collision and duplicated work:** In `.github/workflows/ci.yml`, `prepare`, `static-checks`, `build`, and all three `test` matrix legs call `actions/cache` with the exact same `key`: `${{ runner.os }}-turbo-${{ hashFiles('pnpm-lock.yaml') }}-${{ github.sha }}`. Because `prepare` saves that exact key first, every downstream job hits it and skips post-job saving — so `.turbo/cache` never accumulates `lint`, `typecheck`, app `build`, or `test:coverage` artifacts (only `rharkor/caching-for-turbo` persists them), while paying wasted save-check overhead. In addition, `prepare` runs a raw `pnpm --filter "$PKG" db:generate` bash loop (with a separate `prisma-clients-*` cache) immediately before `turbo run build` (which runs `db:generate` again via `dependsOn`), and `e2e.yml` builds `@mattbutlerengineering/rialto` sequentially right before `@mbe/gen^...` (which already contains Rialto).
2. **27 workflows bypass Turbo caching:** Only 12 workflows wire `rharkor/caching-for-turbo`. 27 workflows invoke `pnpm build`, `pnpm test`, or `pnpm turbo` completely cold — including `pulumi-preview.yml` (even though `pulumi-up.yml` is cached), `lighthouse.yml`, `storybook.yml`, `mutation-testing.yml`, `visual-noise-floor.yml`, and roughly 18 scheduled workflows that cold-rebuild `@mbe/cli...` or `@mbe/gh-client...` on every run.
3. **Unbounded local cache growth:** No `cacheMaxAge` or `cacheMaxSize` is configured in `turbo.json`, so local `.turbo/cache` has grown to 1.5 GB (9,851 files). Meanwhile, explicit `"cacheDir": ".turbo/cache"` is intentionally pinned to prevent Turbo's automatic Git worktree cache sharing (`#3593`, verified by `scripts/__tests__/turbo-cache-dir.test.mjs` and `scripts/repro-turbo-worktree-cache.sh`).
4. **Unused Turbo 2.10–2.11 features:** Across all 39 workflows invoking Turbo/pnpm tasks, there are zero uses of `--affected`, `turbo query affected`, or `--summarize`. Instead, `deploy-static.yml` maintains hand-written `dorny/paths-filter` dependency closures. None of Turbo 2.11's `futureFlags` are enabled, and `ci.yml`'s `test` job calls `pnpm turbo test:coverage` rather than the explicit `turbo run` form.
5. **Stale documentation:** `docs/TURBO.md` still documents deleted Vercel Remote Cache `turbo login`/`turbo link` CI steps (removed in `#3388`) and a broken cache-clear command (`pnpm turbo prune && rm -rf node_modules/.cache/turbo` — `turbo prune` emits `./out`, and our cache lives at `.turbo/cache`). `docs/agents-reference.md` likewise still claims CI authenticates to Vercel Remote Cache using `TURBO_TOKEN`/`TURBO_TEAM`.

## Decision

1. **Separate read vs. write cache roles in CI and DRY remote-cache setup:**
   - Keep `prepare` as the single writer of the pruned `.turbo/cache` snapshot in `ci.yml`, and have it save only on `refs/heads/main` (every run restores); switch downstream jobs (`static-checks`, `build`, and `test` legs) to read-only `actions/cache/restore` while relying on `rharkor/caching-for-turbo` to persist per-task remote artifacts.
     - _Amended 2026-12-26 (Owner decision, [#14050](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/14050)):_ saving on every run minted a new entry per push and filled the 10 GB quota, evicting the per-task entries that `lint` and `typecheck` depend on. Trade-off: outside main, downstream jobs no longer get a same-run snapshot; they restore main's through `restore-keys` and use the per-task remote cache. Revert if PR job times get worse.
   - Extract the repeated `rharkor/caching-for-turbo` + `.turbo/cache` restore snippet into a shared composite GitHub action (planned follow-up) and wire it into high-frequency uncached workflows (`pulumi-preview.yml`, `lighthouse.yml`, `storybook.yml`, `mutation-testing.yml`, `visual-noise-floor.yml`, and the `@mbe/cli`/`@mbe/gh-client` scheduled workflows).
   - Remove the redundant `db:generate` bash loop in `ci.yml`'s `prepare` job (let `turbo run build` invoke `db:generate` once through the graph) and remove the duplicate `@mattbutlerengineering/rialto` build ahead of `@mbe/gen^...` in `e2e.yml`.

2. **Use explicit `turbo run` and diagnostic summaries:**
   - Invoke `turbo run <task>` explicitly in all CI workflows (for example, `pnpm turbo run test:coverage` in `ci.yml`) to prevent collisions with future Turbo CLI subcommands.
   - Enable `--summarize` on diagnostic/nightly runs when investigating unexpected cache misses.

3. **Bound local cache size while preserving worktree isolation and CI HEAD-hash pinning:**
   - Add `"cacheMaxAge": "14d"` and `"cacheMaxSize": "2GB"` to root `turbo.json` so Turborepo evicts stale local artifacts automatically in a background thread on startup.
   - Keep explicit `"cacheDir": ".turbo/cache"` to preserve `#3593` Git worktree isolation (`scripts/__tests__/turbo-cache-dir.test.mjs`) unless a future audit confirms no cached outputs embed absolute worktree paths.
   - Keep `scripts/prune-turbo-cache.mjs` in CI's `prepare` job because it pins 100% of HEAD's live task hashes (native `cacheMaxSize` evicts strictly by age/mtime and cannot pin HEAD hashes under GitHub Actions' 10 GB cache quota).

4. **Enable Turbo 2.11 `futureFlags` and transition to task-level affected detection:**
   - Opt into the following `futureFlags` in root `turbo.json`:
     - `strictTaskEntrypointSelection: true` (avoids creating empty entrypoints for packages lacking a requested script such as `db:generate` or `size:check`)
     - `affectedUsingTaskInputs: true` (makes `--affected` and `turbo query affected` respect task `inputs` globs)
     - `filterUsingTasks: false` (kept off: with it on, `--filter=...[ref]` stops selecting a changed package's dependents, which empties the pre-push, precheck and `pre-commit:full` affected lanes; pinned by `scripts/__tests__/turbo-filter-dependents.test.mjs`, #13839)
     - `githubActionsRemoteBaseRefFallback: true` (handles detached `actions/checkout` refs cleanly)
     - `watchUsingTaskInputs: true`
     - `pruneIncludesGlobalFiles: true` (supports [ADR-080](ADR-080-service-dockerfiles-use-turbo-prune-for-isolated-layer-caching.md))
     - `errorsOnlyShowHash: true`
   - Update `"$schema"` from `https://turbo.build/schema.json` to `https://turborepo.dev/schema.json` (and optionally adopt `turbo.jsonc` comments to replace `"//"` JSON keys). Plan `globalConfiguration: true` migration for a scheduled cache-reset milestone aligned with Turbo 3.0.
   - Progressively replace hand-maintained `dorny/paths-filter` package closures (such as in `deploy-static.yml`) with `turbo query affected` / `--affected` on `filter: blob:none`, `fetch-depth: 0` checkouts.

5. **Define the remote cache migration trigger:**
   - Continue using `rharkor/caching-for-turbo` backed by GitHub Actions cache while the 10 GB repository quota stays healthy.
   - Migrate to free, tokenless Vercel Remote Cache via GitHub OIDC (`vercel/setup-turborepo-remote-cache-action`, with `remoteCache.signature: true` and `futureFlags.longerSignatureKey: true` for HMAC-SHA256 artifact integrity) if GitHub Actions cache eviction pressure recurs or developer-to-CI remote cache sharing becomes a priority.

6. **Keep Turbo docs aligned with reality:**
   - Update [docs/TURBO.md](../TURBO.md) and [docs/agents-reference.md](../agents-reference.md) to reflect `rharkor/caching-for-turbo`, correct `.turbo/cache` cleanup instructions, and retire obsolete Vercel PAT `turbo login`/`turbo link` CI instructions.

## Consequences

- Downstream CI jobs stop wasting time on doomed `actions/cache` post-job save checks, and uncached workflows (`pulumi-preview.yml`, `lighthouse.yml`, `storybook.yml`, and CLI/gh-client routines) reuse `prepare`'s cached artifacts instead of cold-building.
- Developer machines stay bounded at 2 GB / 14 days for `.turbo/cache` without manual cleanup and without breaking `#3593` worktree isolation.
- Enabling `futureFlags` aligns the repository with Turborepo 3.0 semantics and unlocks task-input-aware affected queries (`--affected`); `--filter` selection stays package-based (see `filterUsingTasks` above).
- **Trade-off:** Consolidating `dorny/paths-filter` onto `turbo query affected` requires `filter: blob:none` / `fetch-depth: 0` checkouts and depends on accurate `build.inputs` from [ADR-077](ADR-077-turbo-cache-purity-and-task-input-correctness.md).

## Alternatives Considered

- **Replace `scripts/prune-turbo-cache.mjs` with native `cacheMaxSize` in CI:** Rejected. Native eviction is strictly age/mtime-based and cannot guarantee that HEAD's live hashes stay pinned before `actions/cache` uploads the tarball.
- **Remove explicit `cacheDir` to enable Turbo worktree cache sharing:** Rejected for now. `#3593` reproduced cross-worktree cache contamination (`scripts/repro-turbo-worktree-cache.sh`), and outputs such as `tsconfig.tsbuildinfo` or sourcemaps can embed checkout paths.
- **Migrate immediately to Vercel Remote Cache or a self-hosted S3/R2 server:** Deferred. `rharkor/caching-for-turbo` works with zero external accounts or secrets today; defining a clear migration trigger avoids premature infrastructure churn while preserving the OIDC upgrade path.
- **Keep `actions/cache` saving under unique per-job keys (`...-static-checks`, `...-test`):** Rejected. It multiplies tarball storage against GitHub's 10 GB cap and duplicates `rharkor/caching-for-turbo`, which already persists per-task artifacts across jobs and runs.

## Links

- Amends: [ADR-015](ADR-015-monorepo-tooling.md)
- Root config & workflows: [turbo.json](../../turbo.json), [ci.yml](../../.github/workflows/ci.yml), [deploy-static.yml](../../.github/workflows/deploy-static.yml)
- Cache pruning & worktree isolation: [prune-turbo-cache.mjs](../../scripts/prune-turbo-cache.mjs), [turbo-cache-dir.test.mjs](../../scripts/__tests__/turbo-cache-dir.test.mjs), [repro-turbo-worktree-cache.sh](../../scripts/repro-turbo-worktree-cache.sh)
- Docs to update: [docs/TURBO.md](../TURBO.md), [docs/agents-reference.md](../agents-reference.md)
- Related ADRs: [ADR-036](ADR-036-pr-ci-finishes-in-under-15-minutes.md), [ADR-077](ADR-077-turbo-cache-purity-and-task-input-correctness.md), [ADR-078](ADR-078-turbo-graph-parallelism-and-deferred-hashing.md), [ADR-080](ADR-080-service-dockerfiles-use-turbo-prune-for-isolated-layer-caching.md)

---
id: ADR-078
title: Parallelize Typecheck and Lint With Transit Nodes and Use Deferred Hashing for Generated Inputs
status: active
date: "2026-12-24"
---

# ADR-078: Parallelize Typecheck and Lint With Transit Nodes and Use Deferred Hashing for Generated Inputs

## Context

Three task-graph bottlenecks slow down cold CI runs (against [ADR-036](ADR-036-pr-ci-finishes-in-under-15-minutes.md)'s 15-minute p90 PR CI SLA) and force special-case exceptions in our Turbo hash tests:

1. **Unnecessary `^build` serialization on `lint` and `typecheck`:** Inspecting every internal package's `package.json` `exports` shows that 14 of 15 internal workspace packages already expose `"types": "./src/..."` pointing directly at TypeScript source. Only `@mattbutlerengineering/rialto` points `"types"` at compiled declarations (`./dist/lib/*.d.ts`). Yet root `turbo.json` declares `"dependsOn": ["^build", "db:generate"]` for both `lint` and `typecheck`, forcing static checks to wait for sequential upstream `^build` layers they do not need.
2. **Eager upfront hashing of `size:check` outputs:** `size:check` declares `"dependsOn": ["build"]` and `"inputs": ["dist/**", "package.json", "scripts/**"]`. Because Turborepo hashes inputs eagerly before dependencies execute, `size:check` hashes whatever stale (or absent) `dist/` existed before `build` ran — which is why `scripts/__tests__/turbo-task-inputs.test.mjs` had to filter `#size:check` out of its runtime-written-path invariant.
3. **Runtime-written Prisma client inputs (`#10180`, `#10009`):** Root `turbo.json`'s `src/**` globs hash 63 gitignored files under `services/{agent,reservations,users}/src/generated/prisma/**` into 9 tasks (`build`, `lint`, `typecheck` per service). That remains the sole runtime-written-path exception pinned in `scripts/__tests__/turbo-task-inputs.test.mjs` because excluding them without deferred hashing could let a schema change replay a stale typecheck.
4. **Cold-start `dev` failure:** Root `turbo.json`'s `dev` task omits `dependsOn: ["^build"]`, so running `pnpm dev` on a fresh checkout starts Vite before `@mattbutlerengineering/rialto` emits `dist/lib/rialto.js`.

## Decision

1. **Use a Turborepo Transit Node to parallelize `lint` and `typecheck`:**
   - Add a scriptless transit task in root `turbo.json`:
     `"transit": { "dependsOn": ["^transit"] }`
   - Change root `lint` and `typecheck` `dependsOn` from `["^build", "db:generate"]` to `["transit", "db:generate"]`. This preserves full upstream source-code cache invalidation across the workspace dependency graph while letting `lint` and `typecheck` execute immediately in parallel without waiting for upstream builds.
   - Retain compiled-output `build` edges only for packages whose consumers require compiled artifacts (specifically `@mattbutlerengineering/rialto#build` for consumers of its `./dist/lib/*.d.ts` declarations).

2. **Adopt Turbo 2.10+ deferred input hashing (`mode: "dependencyOutputs"`):**
   - For consumers depending on `@mattbutlerengineering/rialto#build` during `typecheck`, hash `dist/**/*.d.ts` via `{ "mode": "dependencyOutputs", "globs": ["dist/**/*.d.ts"], "from": ["@mattbutlerengineering/rialto#build"] }` so implementation-only edits inside Rialto that do not alter `.d.ts` declarations do not invalidate downstream typechecks.
   - For `size:check`, replace eager `"dist/**"` with `{ "mode": "dependencyOutputs", "globs": ["dist/**"], "from": ["build"] }` so Turborepo hashes the freshly built bundles after `build` completes (and hits cache when source changes emit byte-identical bundles).
   - For the three Prisma services (`services/{agent,reservations,users}`), exclude `"!src/generated/**"` from eager `src/**` globs and add `{ "mode": "dependencyOutputs", "globs": ["src/generated/**"], "from": ["db:generate"] }` (matching `db:generate`'s declared `"outputs": ["src/generated/**"]`). This closes the final runtime-written-path exception tracked in `scripts/__tests__/turbo-task-inputs.test.mjs`.

3. **Order `dev` startup and support sidecar services:**
   - Add `dependsOn: ["^build"]` (or at minimum compiled dependency builds) to `dev` so fresh checkouts build `@mattbutlerengineering/rialto` before launching Vite dev servers.
   - Allow application-level `turbo.json` files to declare backing API services using Turbo 2.5's `with` key (for example, hospitality declaring its backing service `dev` tasks) so filtered `turbo run dev --filter=@mbe/<app>` starts runtime dependencies automatically.

4. **Update tooling for deferred-hash dry-runs (planned alongside rollout):**
   - Because tasks using `mode: "dependencyOutputs"` report `hash: null` with a `hashReason` in `turbo --dry=json`, update `scripts/__tests__/turbo-task-inputs.test.mjs` and `scripts/prune-turbo-cache.mjs` to handle `hash: null` explicitly rather than failing or silently dropping entries.

## Consequences

- Cold `static-checks` wall-clock time drops because `lint` and `typecheck` start immediately in parallel across packages instead of waiting behind sequential `^build` chains. Combined with opt-in `MBE_TYPECHECK_ENGINE=tsgo` (`scripts/run-typecheck.mjs`, benchmarked at 4.82x faster in `docs/tsgo-typecheck-benchmark.md`), this directly supports [ADR-036](ADR-036-pr-ci-finishes-in-under-15-minutes.md).
- Implementation-only edits in `@mattbutlerengineering/rialto` stop invalidating downstream app typechecks when `.d.ts` files are unchanged.
- `size:check` and Prisma services become race-free under concurrent runs, and `scripts/__tests__/turbo-task-inputs.test.mjs` can enforce zero runtime-written inputs across every task with no special-case exceptions.
- **Trade-off:** Tasks using deferred hashing report `hash: null` in `--dry=json`, so pre-execution tooling (`prune-turbo-cache.mjs`, dry-run hash-diff probes) cannot inspect their final hash before dependencies execute. `turbo-task-inputs.test.mjs` will need to test those tasks via their upstream `db:generate` / `build` hash or an executed run summary.

## Alternatives Considered

- **Adopt TypeScript Project References (`tsc -b`) across workspace packages:** Rejected, matching Turborepo's official TypeScript guide. Project References introduce a second caching layer (`.tsbuildinfo`) that competes with Turborepo's task cache and complicates configuration with minimal benefit over Transit Nodes plus `tsgo`.
- **Drop `dependsOn` completely from `lint` and `typecheck`:** Rejected. Removing the dependency edge breaks cache correctness because edits in upstream internal packages would no longer invalidate dependent apps' caches.
- **Use `mode: "jit"` instead of `mode: "dependencyOutputs"` for `size:check` and Prisma:** Rejected for these two cases. Both `build` and `db:generate` already declare explicit `outputs`, so `dependencyOutputs` directly binds the hash to the declared output contract rather than re-globbing the workspace filesystem.
- **Keep Prisma `src/generated/**` eagerly hashed forever:** Rejected. Leaving 63 gitignored runtime-written files inside eager `src/**` globs forces permanent exception logic in `scripts/__tests__/turbo-task-inputs.test.mjs` and allows mid-run hash drift under concurrent execution.

## Links

- Amends: [ADR-015](ADR-015-monorepo-tooling.md)
- Root config: [turbo.json](../../turbo.json)
- Existing guards & tooling: [turbo-task-inputs.test.mjs](../../scripts/__tests__/turbo-task-inputs.test.mjs), [prune-turbo-cache.mjs](../../scripts/prune-turbo-cache.mjs), [run-typecheck.mjs](../../scripts/run-typecheck.mjs)
- Benchmark reference: [tsgo-typecheck-benchmark.md](../tsgo-typecheck-benchmark.md)
- Related ADRs: [ADR-036](ADR-036-pr-ci-finishes-in-under-15-minutes.md), [ADR-077](ADR-077-turbo-cache-purity-and-task-input-correctness.md), [ADR-079](ADR-079-turbo-ci-caching-change-detection-and-eviction.md)

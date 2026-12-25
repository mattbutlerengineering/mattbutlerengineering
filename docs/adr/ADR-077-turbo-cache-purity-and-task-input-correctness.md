---
id: ADR-077
title: Turborepo Tasks Are Pure, Strictly Scoped by Inputs and Outputs, and Never Hash Auth Credentials
status: active
date: "2026-12-24"
---

# ADR-077: Turborepo Tasks Are Pure, Strictly Scoped by Inputs and Outputs, and Never Hash Auth Credentials

## Context

An empirical audit of our `turbo@2.11.13` configuration (`turbo.json`, 28 package-level `turbo.json` overrides, all workspace `package.json` scripts, and `.github/workflows/*.yml`) verified eight concrete cache-correctness and cache-busting defects via live `turbo --dry=json` runs:

1. **`globalEnv` hashes auth credentials:** `turbo.json` lists `"globalEnv": ["TURBO_TOKEN", "TURBO_TEAM"]`. Listing them overrides Turborepo's built-in `TURBO_*` exclusion and forces their values into `globalCacheInputs.environmentVariables.configured`. Verified live via `turbo run build --filter=@mbe/types --dry=json`:
   - `TURBO_TOKEN=tok_a TURBO_TEAM=team_a` -> hash `534475c46fe3caa5`
   - `TURBO_TOKEN=tok_b TURBO_TEAM=team_a` -> hash `9df06e366dcd3356`
   - unset -> hash `fab7cc9846093c86`
     This directly contradicts [ADR-015](ADR-015-monorepo-tooling.md)'s claim that `TURBO_*` variables cannot invalidate a cache hit, splits CI (`rharkor/caching-for-turbo`) hashes from local dev and non-proxy CI workflows, would break token rotation / OIDC (0% hit rate), and risks `scripts/prune-turbo-cache.mjs` pruning live CI entries if run without the proxy environment variables set.
2. **Over-broad `globalDependencies`:** `turbo.json` puts `eslint.config.js` and `packages/config/**` (32 files, including 8 unit test files under `packages/config/{eslint,vitest}/*.test.ts` and `prettier/index.js`) in `globalDependencies`. Editing a Prettier config or a config unit test invalidates all 198 tasks across 33 packages, even though `lint` and `typecheck` already scope their own tool configs.
3. **False-green `lint` and `typecheck` replays from narrow `src/**` allowlists:**
   - `@mbe/edge-worker#lint` (`infrastructure/worker`) runs `eslint .` but hashes only 3 files (`../../eslint.config.js`, `eslint.config.js`, `package.json`) — zero `.js`/`.mjs` source files.
   - `@mbe/infrastructure#lint` (`infrastructure/pulumi`) runs `eslint *.ts` but hashes only 4 files — zero `.ts` files.
   - `@mbe/acmm#lint` (`plugins/acmm`) runs `eslint .` but hashes only 4 files — zero `scripts/**/*.js` files.
   - `@mbe/agent-service#lint` and `#typecheck` cover `evals/` (`services/agent/tsconfig.eval.json`), but `evals/**` is missing from both input sets.
   - `@mbe/marketing#lint` and `#typecheck` cover `pwa/` and `vite.config.ts` (`apps/marketing/tsconfig.node.json`), but neither is in `lint.inputs` or `typecheck.inputs`.
   - `@mattbutlerengineering/rialto#lint` runs `eslint .` but misses `scripts/**` and root `*.ts`.
   - All 8 packages carrying `eslint-suppressions.json` (`apps/{gen,hospitality,rialto-web}`, `packages/{auth,rialto,service-bootstrap}`, `services/{agent,reservations}`) omit it from root `lint.inputs`.
4. **Incomplete `build.inputs` forcing 6 workflows to bypass Turbo:** All 4 Vite apps (`apps/{gen,hospitality,marketing,rialto-web}`) omit `index.html`, `public/**`, `.env*`, and `$TURBO_ROOT$/scripts/vite-plugin-sri.mjs` (imported by every app's `vite.config.ts`). Additionally, `apps/hospitality` omits `vite.manualChunks.ts`; `apps/marketing` omits `pwa/**`, `$TURBO_ROOT$/apps/gen/src/**` (aliased as `@gen`), and `VISUAL_FROZEN_DATA` from `build.env` (stripped under Strict Env Mode); and `apps/rialto-web` omits `route-html.ts`, `token-count.config.ts`, and `component-count.config.ts`. Because of these gaps, 6 workflows (`deploy-static.yml`, `preview-deploy.yml`, `pulumi-up.yml`, `e2e.yml`, `rialto-web-e2e.yml`, `apps-visual.yml`) split builds into `pnpm build --filter '@mbe/<app>^...'` plus an uncached `pnpm --dir apps/<app> build`, while `ci.yml`'s `build` and `size:check` still risk stale replays.
5. **Side-effecting `SENTRY_AUTH_TOKEN` in `build.passThroughEnv`:** All 4 Vite configs disable `sentryVitePlugin` when `SENTRY_AUTH_TOKEN` is unset; when set, it uploads sourcemaps and deletes `./dist/**/*.map`. Because `passThroughEnv` is unhashed, two distinct `dist/` trees share the exact same cache key.
6. **Nested `pnpm --filter` inside `build` scripts and non-deterministic build mutations:** `apps/gen/package.json` and `apps/rialto-web/package.json` prefix `build` with `pnpm --filter @mbe/types build && pnpm --filter @mbe/api-client build &&`, bypassing Turbo's cache (already satisfied by `dependsOn: ["^build"]`) and creating concurrent write races into `packages/types/dist/` and `packages/api-client/dist/`. Meanwhile, `packages/rialto/scripts/generate-all.ts` embeds `new Date().toISOString()` into `dist/manifest.json`, writes tracked `registry.json` (not in `outputs`), and mutates `packages/rialto/package.json` in place; `packages/rialto-plugin/scripts/generate-reference.ts` embeds today's date into `generated/component-reference.md`.
7. **Broken `test:coverage` and `db:generate` graph edges/inputs:** `test:coverage` (and `shard1`/`shard2`) declares `"dependsOn": ["^build"]` without `"db:generate"` (unlike `build`, `lint`, `typecheck`, and `test`). `db:generate.inputs` hashes only `prisma/schema.prisma`, omitting Prisma 7's `prisma.config.ts` and `$TURBO_ROOT$/packages/database/src/prisma-config.ts`.
8. **Missing `test-results/**` outputs and duplicated package overrides:** `packages/config/vitest/base.js` writes `test-results/junit.xml`, and `ci.yml` uploads `*/test-results/*.xml` and `*/*/test-results/*.xml`, yet `turbo.json` omits `test-results/**` from `test` and `test:coverage` `outputs` — so every CI cache hit drops JUnit XML from the uploaded artifact. Finally, 22 of 27 package `turbo.json` overrides exist mainly to exclude `!**/*.md` from `test`/`test:coverage`, and 50 Playwright specs still invalidate Vitest in `apps/{rialto-web,marketing,gen}` (`rialto-web`: 28, `marketing`: 14, `gen`: 8; plus `e2e/a11y.test.ts` in `hospitality`).

## Decision

Every task configured in `turbo.json` and package-level `turbo.json` files must obey eight rules:

1. **Never hash `TURBO_*` auth or transport variables:** Remove `"globalEnv": ["TURBO_TOKEN", "TURBO_TEAM"]` from `turbo.json`. Turborepo reads those as system variables natively without adding them to the global hash.
2. **Keep `globalDependencies` minimal:** Remove `eslint.config.js` and `packages/config/**` from `globalDependencies` and scope shared tooling configs to the exact tasks that consume them:
   - `lint.inputs`: `$TURBO_ROOT$/eslint.config.js`, `$TURBO_ROOT$/packages/config/eslint/**`, and `!$TURBO_ROOT$/packages/config/eslint/*.test.ts`.
   - `build.inputs` and `typecheck.inputs`: `$TURBO_ROOT$/packages/config/typescript/**`.
   - `test.inputs` and `test:coverage*.inputs`: `$TURBO_ROOT$/packages/config/vitest/**` and `!$TURBO_ROOT$/packages/config/vitest/*.test.ts`.
     Keep only genuinely global files (such as `patches/**`) in `globalDependencies`.
3. **Default `build`, `lint`, and `typecheck` inputs to `$TURBO_DEFAULT$` minus exclusions (or explicit full coverage):** Ensure every package's `build`, `lint`, and `typecheck` hashes cover all files the underlying tool actually reads — including `index.html`, `public/**`, `.env*`, `eslint-suppressions.json`, `evals/**`, `pwa/**`, `scripts/**`, `vite.manualChunks.ts`, `route-html.ts`, `token-count.config.ts`, `component-count.config.ts`, `$TURBO_ROOT$/scripts/vite-plugin-sri.mjs`, and `$TURBO_ROOT$/apps/gen/src/**` (for `apps/marketing`). Declare `VISUAL_FROZEN_DATA` in `apps/marketing/turbo.json` `build.env`.
4. **Invert `!**/*.md` into root `test`/`test:coverage` and exclude Playwright specs uniformly:** Place `"!**/*.md"` in root `turbo.json`'s `test` and `test:coverage` `inputs`, keeping overrides only for packages whose suites genuinely read markdown (`apps/gen`, `apps/hospitality`, `services/reservations`, and `scripts`). Exclude Playwright-only specs (`!e2e/**/*.spec.ts`, `!e2e/a11y.test.ts`) from Vitest hashes across all four apps after verifying none appear in Vitest's `include` globs (extending the `PLAYWRIGHT_ONLY` check in `scripts/__tests__/turbo-test-inputs-coverage.test.mjs`).
5. **Keep `build` pure, deterministic, and free of nested workspace builds:**
   - Forbid nested `pnpm --filter ... build` calls inside package `build` scripts (remove them from `apps/gen/package.json` and `apps/rialto-web/package.json`, declaring direct dependencies where imported).
   - Decouple Sentry sourcemap injection/upload and `dist/**/*.map` deletion from `vite build` into a dedicated post-build deploy step so `dist/` is identical regardless of `SENTRY_AUTH_TOKEN`, then remove `SENTRY_*` from `build.passThroughEnv`.
   - Remove wall-clock timestamps and in-place `package.json` mutation from `packages/rialto/scripts/generate-all.ts` and `packages/rialto-plugin/scripts/generate-reference.ts`, and include `packages/rialto/registry.json` if emitted during `build` (or move regeneration out of `build`).
   - Delete dead configuration: `.next/**` / `!.next/cache/**` from `build.outputs`, unused `PUBLIC_*` from `build.env`, redundant `DATABASE_URL` in `test:coverage*.passThroughEnv`, the unused `clean` task, the dead `tasks.typecheck` block in `scripts/turbo.json`, and the no-op `"build": "tsc --noEmit"` script in `packages/hospitality-sidenav/package.json`.
6. **Complete Prisma task edges and inputs:** Add `"db:generate"` to `test:coverage` (and shard) `dependsOn`, and add `"prisma.config.ts"` and `"$TURBO_ROOT$/packages/database/src/prisma-config.ts"` to `db:generate.inputs`.
7. **Cache JUnit XML outputs:** Add `"test-results/**"` to `outputs` for `test`, `test:coverage`, `test:coverage:shard1`, and `test:coverage:shard2` so CI cache hits still restore `test-results/junit.xml`.
8. **Enforce mechanically (planned follow-up):** Add `eslint-plugin-turbo` (`turbo/no-undeclared-env-vars`) to the ESLint flat config, run `turbo boundaries` alongside `depcruise` to catch cross-package relative imports bypassing the package graph, and extend the live `turbo --dry=json` probes in `scripts/__tests__/turbo-task-inputs.test.mjs` and `scripts/__tests__/turbo-test-inputs-coverage.test.mjs` to cover `lint` and `typecheck` as well as `test`.

## Consequences

- Removing `TURBO_TOKEN` and `TURBO_TEAM` from `globalEnv` causes a single one-time cache reset, after which CI proxy runs, local checkouts, and future OIDC/Vercel Remote Cache runs compute identical task hashes.
- Narrowing `globalDependencies` stops unrelated `eslint.config.js`, Prettier, and `packages/config` test edits from busting every build and test across the monorepo. `scripts/__tests__/turbo-lockfile-global-dependency.test.mjs` must be updated where it asserts `packages/config` files live in `globalCacheInputs.files`.
- Inverting `!**/*.md` into root `turbo.json` lets us delete roughly 18 boilerplate package `turbo.json` files and prevents new packages (such as `packages/rialto-plugin`) from silently forgetting the exclusion.
- Once `build.inputs` is complete and Sentry upload is decoupled from `vite build`, the 6 deploy/E2E workflows can drop their split `^...` plus uncached `pnpm --dir apps/<app> build` workaround and reuse cached `dist/` outputs directly. Until both land, those workflows must keep their existing safety split.
- Adding `eslint-plugin-turbo` and `turbo boundaries` introduces new static checks that will initially flag existing cross-package relative imports (such as `apps/hospitality/vite.config.ts` importing `../../scripts/vite-plugin-sri.mjs` and `services/*/prisma.config.ts` importing `../../packages/database/src/prisma-config.js`) and require explicit allowlisting or extraction during rollout.

## Alternatives Considered

- **Leave `TURBO_TOKEN`/`TURBO_TEAM` in `globalEnv` and only fix `ADR-015` prose:** Rejected. It permanently partitions CI and local caches and breaks token rotation or OIDC completely.
- **Keep explicit `src/**` allowlists on `build`/`lint`/`typecheck` and patch gaps one package at a time:** Rejected. Our audit proved allowlists fail silently whenever a package uses `evals/`, `pwa/`, `scripts/`, `public/`, `index.html`, or root-level files. `$TURBO_DEFAULT$` minus exclusions fails safe by default.
- **Keep Sentry upload inside `vite build` and move `SENTRY_AUTH_TOKEN` to `env`:** Rejected. Hashing a secret rotates the key per token and still forces deploy jobs to rebuild Vite from scratch instead of reusing CI's built `dist/`.
- **Rely solely on `depcruise` instead of adding `turbo boundaries`:** Rejected. `depcruise` checks architectural layering on source code, whereas `turbo boundaries` specifically guards Turborepo's package-graph caching invariants (undeclared dependencies and imports escaping a package directory).

## Links

- Amends: [ADR-015](ADR-015-monorepo-tooling.md)
- Root config: [turbo.json](../../turbo.json)
- Existing guards: [turbo-task-inputs.test.mjs](../../scripts/__tests__/turbo-task-inputs.test.mjs), [turbo-test-inputs-coverage.test.mjs](../../scripts/__tests__/turbo-test-inputs-coverage.test.mjs), [turbo-lockfile-global-dependency.test.mjs](../../scripts/__tests__/turbo-lockfile-global-dependency.test.mjs)
- Cache pruner: [prune-turbo-cache.mjs](../../scripts/prune-turbo-cache.mjs)
- Related ADRs: [ADR-036](ADR-036-pr-ci-finishes-in-under-15-minutes.md), [ADR-078](ADR-078-turbo-graph-parallelism-and-deferred-hashing.md), [ADR-079](ADR-079-turbo-ci-caching-change-detection-and-eviction.md)

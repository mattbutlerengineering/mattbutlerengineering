---
id: ADR-080
title: Service Dockerfiles Use turbo prune --docker for Isolated Layer Caching
status: active
date: "2026-12-24"
---

# ADR-080: Service Dockerfiles Use turbo prune --docker for Isolated Layer Caching

## Context

Our three backend service Dockerfiles (`services/agent/Dockerfile`, `services/reservations/Dockerfile`, `services/users/Dockerfile`) build container images for DigitalOcean App Platform without `turbo prune`:

- Each Dockerfile copies the **entire root `pnpm-lock.yaml`**, `pnpm-workspace.yaml`, `package.json`, `patches/`, plus 7–12 hand-maintained `COPY packages/*/package.json` and `tsconfig.json` lines (requiring custom drift guard `scripts/check-dockerfile-deps.js` to keep them in sync with workspace imports).
- Because the root lockfile is global to the monorepo, **any** unrelated dependency change (such as a Playwright, marketing, or Storybook bump) invalidates Docker's `RUN pnpm install --frozen-lockfile` layer for all three backend services.
- Build stages execute sequential `pnpm --filter <pkg> build && ...` commands instead of leveraging Turbo's parallel task graph.
- `services/agent/Dockerfile` prunes `pnpm store path` after install (`#12699`) to avoid carrying every package twice in image layers, whereas `services/reservations/Dockerfile` and `services/users/Dockerfile` do not.

## Decision

1. **Standardize all three service Dockerfiles on `turbo prune @mbe/<service> --docker`:**
   - Adopt the official three-stage layout (`prepare` -> `builder` -> `runner`) in `services/agent/Dockerfile`, `services/reservations/Dockerfile`, and `services/users/Dockerfile`, paired with `futureFlags.pruneIncludesGlobalFiles: true` in root `turbo.json` (per [ADR-079](ADR-079-turbo-ci-caching-change-detection-and-eviction.md)) so `globalDependencies` such as `patches/**` are copied automatically into the pruned output.
2. **`prepare` stage (isolated graph and lockfile):**
   - Download a pinned, SHA256-verified standalone `turbo` binary matching the repository's `turbo` version (standalone releases are available starting at `2.11.5+`, and we run `2.11.13`).
   - Run `turbo prune @mbe/<service> --docker` to emit `./out/json/` (pruned `pnpm-lock.yaml` plus only the target service's transitive workspace `package.json` manifests) and `./out/full/` (only transitive workspace sources plus included global files).
3. **`builder` stage (layer-cached install and parallel Turbo build):**
   - Copy `/app/out/json/` first and run `pnpm install --frozen-lockfile --ignore-scripts && rm -rf "$(pnpm store path)"` so dependency layers only rebuild when the service's own transitive lockfile slice changes.
   - Copy `/app/out/full/` second and build with `pnpm turbo run build --filter=@mbe/<service>...` so `db:generate` and upstream packages build in parallel in graph order.
4. **`runner` stage (minimal production image, ADR-063 compliant):**
   - Copy `/app/out/json/` and run `pnpm install --frozen-lockfile --prod --ignore-scripts && rm -rf "$(pnpm store path)"` uniformly across all three services (bringing `reservations` and `users` into parity with `agent`).
   - Copy only compiled `dist/` outputs and generated Prisma clients (`src/generated/prisma`), keeping pinned base-image `@sha256:` digests and non-root `USER app` per [ADR-063](ADR-063-dockerfile-hygiene-is-a-ratcheted-repo-audit-check.md).
5. **Exempt `infrastructure/migrate/Dockerfile`:**
   - The migration runner installs global `prisma` CLI with zero `node_modules` and copies only the three Prisma schemas, `prisma.config.ts` files, and `packages/database/src/prisma-config.ts`. It gains nothing from `turbo prune` and stays exempt.
6. **Retire or simplify manual `COPY`-list drift guards after migration:**
   - Once all three service Dockerfiles use `turbo prune --docker`, simplify or retire `scripts/check-dockerfile-deps.js` where it exists solely to verify hand-maintained workspace `COPY` lists.

## Consequences

- Unrelated frontend, tooling, or test dependency bumps stop invalidating Docker `pnpm install` layers for backend services on DigitalOcean App Platform.
- Adding a new internal workspace package dependency to a service no longer requires editing Dockerfile `COPY` lists by hand; `turbo prune` derives the closure directly from `pnpm-lock.yaml` and `package.json`.
- All three service images gain uniform `pnpm store path` pruning, shrinking image layers for `reservations` and `users`.
- `builder` stages parallelize workspace compilation through `turbo run build --filter=@mbe/<service>...` and can optionally consume BuildKit-mounted secrets for Remote Cache hits during Docker builds if needed later.
- **Trade-off:** The `prepare` stage adds a small pinned binary download (cached by Docker layer until `TURBO_VERSION` bumps) and requires keeping `TURBO_VERSION` aligned with root `package.json` `devDependencies.turbo`. Also verify `patches/**` is present in `./out/json/` or handled cleanly before `pnpm install --frozen-lockfile` (since root `package.json` declares `pnpm.patchedDependencies`).

## Alternatives Considered

- **Keep hand-maintained `COPY` lists and `scripts/check-dockerfile-deps.js`:** Rejected. It prevents drift only at the cost of extra maintenance, and every unrelated lockfile edit still busts Docker's install layer across all three services.
- **Install `turbo` globally via `npm`/`pnpm` inside the `prepare` stage:** Rejected in favor of the checksum-verified standalone binary documented in Turborepo's Docker guide (`2.11.5+`), which is smaller, faster, and integrity-verified without pulling Node package registries into the `prepare` stage.
- **Migrate `infrastructure/migrate/Dockerfile` to `turbo prune`:** Rejected. It intentionally avoids installing workspace `node_modules` altogether.

## Links

- Amends: [ADR-015](ADR-015-monorepo-tooling.md)
- Dockerfiles: [services/agent/Dockerfile](../../services/agent/Dockerfile), [services/reservations/Dockerfile](../../services/reservations/Dockerfile), [services/users/Dockerfile](../../services/users/Dockerfile), [infrastructure/migrate/Dockerfile](../../infrastructure/migrate/Dockerfile)
- Current drift guard: [check-dockerfile-deps.js](../../scripts/check-dockerfile-deps.js)
- Related ADRs: [ADR-063](ADR-063-dockerfile-hygiene-is-a-ratcheted-repo-audit-check.md), [ADR-079](ADR-079-turbo-ci-caching-change-detection-and-eviction.md)

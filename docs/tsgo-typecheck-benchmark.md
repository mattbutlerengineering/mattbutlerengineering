# `tsgo` vs `tsc` Workspace Typecheck Benchmark (`#13266`)

**Date:** 2026-12-23
**Environment:** macOS arm64, Node `v22.22.3`, `tsc 6.0.3` vs `@typescript/native-preview@7.0.0-dev.20260707.2`
**Script:** `node scripts/benchmark-tsgo.mjs --tsgo <tsgo-bin>`

## Summary & Wall-Clock Comparison

| Workload                                                           | `tsc` (s) | `tsgo` (s) |   Speedup | Exit Parity |
| ------------------------------------------------------------------ | --------: | ---------: | --------: | :---------: |
| Full workspace sequential sum (28 packages / 38 projects)          |   127.7 s |     23.1 s | **5.54x** | 28/28 match |
| Full workspace cold wall-clock (`turbo --force` vs parallel 8)     |    79.8 s |     16.5 s | **4.82x** | 28/28 match |
| Full workspace warm Turbo cache (`pnpm turbo run typecheck`)       |    0.49 s |          — |         — |      —      |
| Hospitality closure cold (`@mbe/hospitality...`, 12 pkg / 16 proj) |    45.8 s |      7.7 s | **5.94x** | 12/12 match |
| Hospitality closure warm Turbo cache                               |    0.45 s |          — |         — |      —      |

## Top Heaviest Packages (Per-Package Wall Clock)

| Package                         | `tsc` (ms) | `tsgo` (ms) | Speedup | Exit (`tsc`/`tsgo`) |
| ------------------------------- | ---------: | ----------: | ------: | :-----------------: |
| `@mbe/hospitality`              |     27,389 |       4,937 |    5.5x |       `0`/`0`       |
| `@mbe/reservations-service`     |     12,839 |       2,713 |    4.7x |       `0`/`0`       |
| `@mbe/route-contract`           |     11,565 |       1,952 |    5.9x |       `0`/`0`       |
| `@mattbutlerengineering/rialto` |     10,344 |       1,610 |    6.4x |       `0`/`0`       |
| `@mbe/agent-service`            |      9,351 |       1,466 |    6.4x |       `0`/`0`       |
| `@mbe/marketing`                |      7,645 |       1,345 |    5.7x |       `0`/`0`       |
| `@mbe/rialto-web`               |      6,863 |         888 |    7.7x |       `0`/`0`       |
| `@mbe/gen`                      |      5,298 |         962 |    5.5x |       `0`/`0`       |

All 20 remaining workspace packages (`apps/shell`, `infrastructure/pulumi`, `packages/*`, `services/users`, `tools/cli`) also exited `0`/`0` with **4.0x–9.1x** speedups (min: `@mbe/api-client` 4.0x; max: `@mbe/infrastructure` 9.1x).

## Compatibility & Diagnostic Parity

- **0 / 28** packages reported exit-code mismatches, unsupported `tsconfig` flags, or workspace resolution errors across `apps/*`, `services/*`, `packages/*`, `tools/*`, and `infrastructure/pulumi`.
- `tsgo --showConfig -p apps/hospitality/tsconfig.test.json` emits resolved JSON config cleanly, compatible with `scripts/__tests__/typecheck-covers-tests.test.mjs`.
- **Caveats before CI migration:**
  - `@typescript/native-preview` is a `-dev` preview release (`7.0.0-dev.20260707.2`) and is not yet pinned in root `package.json`.
  - Negative-diagnostic parity (intentional type errors across strict JSX, Prisma, and Zod inference) has not yet been tested; `tsc` emit builds (`pnpm build`) remain on `tsc`.

## Go / No-Go Recommendation

**GO — staged adoption (local `.claude/hooks/pre-push-typecheck.sh` first; keep CI `tsc` authoritative until soak completes).**

- Do **not** switch CI `typecheck` in `#13266` (per AC4).
- Follow-up migration issue: pin `@typescript/native-preview` in root `package.json` / `pnpm-lock.yaml`, add opt-in `tsgo` support in `scripts/run-typecheck.mjs` + `.claude/hooks/pre-push-typecheck.sh` (cutting cold hospitality pre-push wait from **45.8 s → 7.7 s**), validate negative-diagnostic parity, then migrate CI `static-checks` after a clean soak.

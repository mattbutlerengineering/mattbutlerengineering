# Testing practices audit and research (2026-12-13)

Refs #12068, split from #12031. Tracker #12009. Audit and research only: no config, enforcement code or ADR changes here. Playwright suites are covered by #11913 and #11996 and are not re-audited; this document only records their retry settings.

All numbers were taken on 2026-12-13 against `origin/main` at `8982ab1d2`, Node 22, with `pnpm bootstrap:worktree` run first. Paths are relative to the repo root.

## Versions

| Tool                | Version                       | Command                                                                                                                              |
| ------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| vitest              | catalog `^5.1.2`, ran `5.1.2` | `grep -n "vitest" pnpm-workspace.yaml`; banner `RUN  v5.1.2` from any `vitest run` below                                             |
| @vitest/coverage-v8 | catalog `^5.1.2`              | `grep -n "coverage-v8" pnpm-workspace.yaml`; banner `Coverage enabled with v8`                                                       |
| @playwright/test    | `^1.65.2` (root)              | `grep -n "@playwright/test" package.json`                                                                                            |
| Coverage provider   | v8 (Vitest default)           | no `istanbul` string in any vitest config: `grep -rln istanbul --include="vitest.config.*" .` returns nothing outside `node_modules` |

## How each number was taken

- **Configured floor** (lines/branches/functions/statements): the `coverage.thresholds` block of each package's vitest config, found with `find . -name "vitest.config.*" -not -path "*/node_modules/*"` and `grep -n -A6 thresholds <config>`. Hospitality imports `apps/hospitality/.coverage-thresholds.json`. Marketing sets only `lines: 80`. `scripts/vitest.config.mjs` and `plugins/acmm` set none.
- **Measured coverage** (lines/branches/functions/statements, percent): from each package directory, `pnpm exec vitest run --coverage --coverage.reporter=json-summary --coverage.thresholds.lines=0 --coverage.thresholds.branches=0 --coverage.thresholds.functions=0 --coverage.thresholds.statements=0`, then read `total` in `coverage/coverage-summary.json`. Thresholds were zeroed only so a package under its own floor still reports. `CI=1` was set. No `DATABASE_URL` was set, so database-gated suites skipped (see "Skipped tests").
- **Test files**: `find <package-dir> -type f \( -name "*.test.*" -o -name "*.spec.*" \) -not -path "*/node_modules/*" -not -path "*/dist/*"`, counted with `wc -l`. Hospitality's 767 includes Playwright `e2e/*.spec.ts`.
- **Tests**: the `Tests  N passed | M skipped` line of the same `vitest run` as the coverage.
- **`.only` / `.skip` / `.todo` in test files**: `grep -rnE "\b(describe|it|test)\.(only|skip|todo)\(" <package-dir> --include="*.test.*" --include="*.spec.*" --exclude-dir=node_modules --exclude-dir=dist`.

## Audit table

Floor and measured columns are lines/branches/functions/statements.

| Package (dir)                                       | Configured floor   | Measured                | Files | Tests passed (skipped) |
| --------------------------------------------------- | ------------------ | ----------------------- | ----- | ---------------------- |
| @mbe/availability (`packages/availability`)         | 90/80/90/90        | 99.27/94.97/99.15/98.5  | 31    | 526                    |
| @mbe/cancellation-policy                            | 90/80/90/90        | 100/100/100/100         | 2     | 36                     |
| @mbe/agent-core                                     | 85/75/85/85        | 96.59/88.62/98.07/95.89 | 108   | 1836                   |
| @mbe/api-client                                     | 87/75/87/87        | 98.44/94.29/98.43/97.75 | 32    | 464                    |
| @mbe/auth                                           | 85/70/85/85        | 92.23/86.98/88.88/91.32 | 15    | 226                    |
| @mbe/config                                         | 90/80/90/90        | 100/97.56/100/100       | 7     | 131                    |
| @mbe/database                                       | 80/70/80/80        | 97.76/95.74/96.55/97.18 | 5     | 116                    |
| @mbe/gh-client                                      | 80/75/80/80        | 98.4/88.83/94.4/96.78   | 19    | 164                    |
| @mbe/hospitality-sidenav                            | 85/75/85/85        | 98.36/87.96/100/96.74   | 5     | 67                     |
| @mbe/rialto-catalog                                 | 65/55/65/65        | 84.49/81.62/78.34/82.15 | 19    | 302                    |
| @mbe/sentry                                         | 85/70/85/85        | 100/92.63/100/100       | 6     | 95                     |
| @mbe/service-bootstrap                              | 80/70/80/80        | 99.19/95.22/98.49/98.88 | 32    | 401                    |
| @mbe/site-nav                                       | 90/80/90/90        | 100/100/100/100         | 1     | 10                     |
| @mbe/types                                          | 95/85/95/95        | 99.63/96.72/95.91/99.52 | 61    | 721                    |
| @mbe/ui-quality-capture                             | 80/75/80/80        | 97.02/87.75/92.59/96.49 | 1     | 19                     |
| @mattbutlerengineering/rialto (`packages/rialto`)   | 70/55/70/70        | 96.4/89.08/94.24/94.78  | 332   | 5218                   |
| @mbe/users-service (`services/users`)               | 85/70/85/85        | 100/92.53/100/99.12     | 10    | 142                    |
| @mbe/agent-service (`services/agent`)               | 60/40/60/60        | 97.85/90.16/97.5/96.34  | 137   | 2447 (3)               |
| @mbe/reservations-service (`services/reservations`) | 60/40/60/60        | 89.04/88.98/85.23/88.34 | 341   | 5196 (355)             |
| @mbe/cli (`tools/cli`)                              | 10/5/10/10         | 88.5/79.03/89.65/88.34  | 27    | 278                    |
| @mbe/route-contract (`tools/route-contract`)        | 80/70/80/80        | 95.77/84.37/90.43/95.17 | 8     | 94                     |
| @mbe/infrastructure (`infrastructure/pulumi`)       | 95/55/95/95        | 100/64.28/100/100       | 2     | 97                     |
| @mbe/edge-worker (`infrastructure/worker`)          | 88/78/92/88        | 97.56/92.16/99.12/97.04 | 25    | 408                    |
| @mbe/shell (`apps/shell`)                           | 80/80/80/80        | 90.9/96.29/92.85/91.3   | 15    | 38                     |
| @mbe/gen (`apps/gen`)                               | 70/55/70/70        | 92.66/80.97/91.99/89.68 | 63    | 722                    |
| @mbe/marketing (`apps/marketing`)                   | 80/-/-/-           | 97.92/90.51/98.05/95.76 | 71    | 615                    |
| @mbe/rialto-web (`apps/rialto-web`)                 | 80/65/80/80        | 96.36/82.32/98.02/94.77 | 165   | 1271                   |
| @mbe/hospitality (`apps/hospitality`)               | 75/65/65/75 (json) | 96.05/90.94/93.16/94.96 | 767   | 9339                   |
| @mbe/scripts (`scripts`)                            | none               | not measured (see note) | 480   | 8814 (6)               |
| plugins/acmm (`node --test`)                        | none               | not measured            | 46    | not run                |

Notes:

- `scripts`: run from the repo root as `pnpm exec vitest run --config scripts/vitest.config.mjs --coverage --coverage.reporter=json-summary --reporter=dot`. Result `Test Files 5 failed | 475 passed (480)`, `Tests 6 failed | 8814 passed | 6 skipped`. The 6 failures are git-hook and git-remote tests timing out at 60 s (`guard-direct-push-to-main`, `hook-input`, `visual-diff-ref-sweep`, one base-resolution test) inside this isolated worktree, so no `coverage-summary.json` was written. Treat as an environment limit, not a finding about main.
- `plugins/acmm` uses `node --test` (`plugins/acmm/package.json` `test:coverage`), which writes no `coverage-final.json`, so the repo-wide CI step cannot see it.
- `.only`/`.skip`/`.todo` commands above matched only fixture strings (for example `scripts/__tests__/check-ai-antipatterns.test.mjs` lines 395-461, `apps/hospitality/playwright-rules.test.ts` line 66, `packages/rialto/src/test/accessibility/focus-management.accessibility.test.tsx` lines 447-508). **Real `.only`/`.skip`/`.todo` calls: 0 in every package.** The 3 / 355 / 6 skipped tests in the table are runtime skips, covered next.
- Packages with a vitest config: 29 plus `plugins/acmm`. Floors: 28 of 29 have at least one numeric floor.

## Skipped tests

`describe.skipIf` hides tests that `.skip` greps cannot see:

- `services/reservations`: 355 skipped. 25 files named `*.integration.test.ts` use `describe.skipIf(!DATABASE_URL)` (command: `grep -rlE "skipIf|runIf|\.skip\(" services/reservations/src`). They cover availability conflicts, bookable tables, closures, floor plans, RLS isolation. Locally and in the coverage run they skip. In CI they run in a separate step of `ci.yml`, "Run RLS integration suites against the owner role", which names the 25 files by hand (`sed -n 1177,1220p .github/workflows/ci.yml`), followed by `node scripts/assert-vitest-ran.mjs services/reservations/rls-integration-results.json`.
- `services/agent`: 3 skipped, `describe.skipIf(!LIVE)` live-model suites (`gen-onboarding-kill-test.live.test.ts`, `gen-form-fill.live.test.ts`, `floor-plan-image-spike.live.test.ts`). Intentional.
- `scripts`: 6 skipped, not investigated.

## How CI enforces coverage

- Each package's `test:coverage` (`vitest run --coverage`) runs through `pnpm turbo test:coverage --concurrency=2 <leg filter>` in `ci.yml` (line 1392), so the per-package floors in each vitest config fail that package's own run.
- Step "Enforce repo-wide coverage threshold" (`ci.yml` line 1629): sums statements across every `*/coverage/coverage-final.json`, compares the percent to `COVERAGE_THRESHOLD: 60` (line 1587). Only statements; no line/branch/function check.
- Step "Enforce agent-core coverage threshold" (line 1663): statements only, hardcoded 80 (error text "below the 80% threshold").
- `.coverage-thresholds.json` (global 60/50/60/60, agent-core 80/70/80/80): `grep -rln "coverage-thresholds" --include="*.mjs" --include="*.ts" --include="*.js" --include="*.yml" --include="*.json" --include="*.sh" .` finds only `apps/hospitality/vitest.config.ts` (which imports the hospitality file) and `plugins/acmm/scripts/*` (an existence check). Nothing reads the root file. Its "enforcement" note describes the CI step, but the CI step has its own hardcoded numbers.
- agent-core therefore has three different floors: 80/70/80/80 (root json, unread), 80 statements (CI step), 85/75/85/85 (its vitest config, the one that binds).
- Playwright `retries` (`grep -rn "retries" --include=playwright.config.ts .`): `apps/hospitality`, `apps/gen`, `apps/marketing`, `apps/rialto-web`: `process.env.CI ? 1 : 0`. `tests/smoke`: `1`. All app configs set `forbidOnly: !!process.env.CI`.

## Findings against the 80 percent rule

The rule exists in prose only. No repo document I searched states it (`grep -rnE "80 ?(%|percent)" AGENTS.md CLAUDE.md docs/claude-reference.md .claude/rules CONTRIBUTING.md` returned nothing) and no check enforces it as a rule.

Measured, with the database-gated suites skipped (as in the coverage run), **28 of 28 measured vitest packages are at or above 80 percent on statements** (lowest: rialto-catalog 82.15). Three individual metrics are below 80:

| Package             | Metric    | Measured | Configured floor |
| ------------------- | --------- | -------- | ---------------- |
| @mbe/rialto-catalog | functions | 78.34    | 65               |
| @mbe/cli            | branches  | 79.03    | 5                |
| @mbe/infrastructure | branches  | 64.28    | 55               |

Not measured: `scripts` (environment failures above) and `plugins/acmm`.

## Gaps with no enforcing check, ranked by guest and venue impact

1. **Booking logic's database suites rely on a hand-kept list.** Availability conflict, bookable-tables, closure and RLS tests (355 tests) skip in the coverage run and only execute from the 25-file list in `ci.yml`. I found no test pinning that list against the files on disk (`grep -rln "rls-integration\|integration.test.ts" scripts/__tests__` finds `ci-job-consolidation.test.mjs`, which only names the job, and `assert-vitest-ran.test.mjs`). A new `describe.skipIf(!DATABASE_URL)` file left off the list passes CI by skipping. Coverage of the DB-backed paths is never measured.
2. **Booking service floor is far under the measured level.** `services/reservations` has a 60/40/60/60 floor against 89/89/85/88 measured, so a roughly 28-point regression on statements passes. Same for `services/agent` (60/40/60/60 vs 97.85/90.16/97.5/96.34) and `apps/hospitality` (75/65/65/75 vs 96/91/93/95), the staff and guest booking UI. No ratchet raises floors as coverage grows.
3. **Booking-adjacent packages are the model, not a gap.** `packages/availability` and `packages/cancellation-policy` have floor 90 and measure 99-100, so the lower floors in gap 2 are the outliers.
4. **CI enforces less than the config files say.** Repo-wide gate is statements at 60 only; the root `.coverage-thresholds.json` is documentation that nothing reads and disagrees with the agent-core config.
5. **Shared UI catalog**: `packages/rialto-catalog` function coverage is 78.34 under an effectively unenforced 65 floor.
6. **Developer tooling**: `tools/cli` has a 10/5/10/10 floor against 88.5 measured; `scripts` has no floor and its suite cannot complete in an isolated worktree; `plugins/acmm` has no coverage output at all.

## Research

### Chosen: Vitest v8 coverage provider, per-package thresholds

- Vitest's default provider is v8; the provider is chosen by `test.coverage.provider` (https://vitest.dev/guide/coverage.html, "Coverage Providers").
- The same page states that since Vitest v3.2.0, AST-based remapping gives V8 coverage reports "identical" to Istanbul's, "the speed of V8 coverage with accuracy of Istanbul coverage", with faster runs and lower memory than Istanbul and no pre-instrumentation step (https://vitest.dev/guide/coverage.html, v8 section).
- Repo evidence it holds: all 29 vitest packages ran with v8 here and 28 produced reports.

### Rejected options

| Option                               | Reason                                                                                                                                                                                                                                                                                                       | Source                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| Istanbul provider                    | Vitest lists its costs: source is transformed before running, slower execution, higher memory; its accuracy edge is gone since v3.2.0. It stays a valid per-package fallback where v8 loads many modules slowly.                                                                                             | https://vitest.dev/guide/coverage.html                                      |
| Jest                                 | The repo's 29 packages all run on Vitest 5; switching has no coverage benefit given the row above. Reasoning from repo state, not a measured comparison.                                                                                                                                                     | https://vitest.dev/guide/migration.html (Vitest's own Jest migration guide) |
| Playwright retries above 1 in CI     | Playwright documents that a failed test is retried in a fresh worker process, and describes retries as a way to cope with flaky tests. Each extra retry costs CI minutes and can mask a flake (our inference, not a Playwright claim). The repo already uses 1 in CI and 0 locally, with `forbidOnly` in CI. | https://playwright.dev/docs/test-retries                                    |
| Mutation testing (Stryker) as a gate | Out of scope for this issue (no enforcement code) and not benchmarked here; listed only as a candidate for the booking engines if line coverage proves to mask weak assertions.                                                                                                                              | https://stryker-mutator.io/docs/                                            |

The migration-guide URL returned HTTP 200 but its contents were not read in this audit; the Jest row rests on repo state alone.

### Suggested follow-ups (not done here)

Each would be its own issue:

1. Pin the 25-file RLS integration list against `*.integration.test.ts` files that use `skipIf(!DATABASE_URL)` (gap 1).
2. Raise `services/reservations` and `apps/hospitality` floors to just under measured, with a ratchet (gaps 2 and 3).
3. Make CI read one floor source (delete or wire `.coverage-thresholds.json`) (gap 4).

## Reproduction

Re-running the per-package commands above on a clean checkout at `8982ab1d2` reproduces every value in the audit table. Run markdown checks with `pnpm repo-audit` and `pnpm check:prettier`.

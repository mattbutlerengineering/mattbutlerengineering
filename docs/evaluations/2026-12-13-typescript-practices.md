# TypeScript strictness and type-aware lint — December 2026

Audit and research for #12073 (split of #12026 steps 1-2, tracker #12009). Nothing here changes code, config or ADRs. Out of scope and not repeated: the typecheck-covers-tests test and the `anyType` antipattern baseline.

Method: `origin/main` at `94a6f10fa`, 2026-12-13, TypeScript 6.0.3 and typescript-eslint 8.74.0 as installed in this worktree. Every number below names the command that produced it. The counting scripts are short and live in the [Appendix](#appendix-counting-scripts) so the doc is the only file this change adds; save each to a scratch path outside the repo and run it as `node <path> <repo-root>`. Source pages were fetched with `curl` on 2026-12-13 and the cited sentence was read in the fetched text; anything not fetched is marked "not verified".

## Audit

### Versions and shared config

| Fact                                                | Value                                                                                                                                                                                             | Command                                                                                                                                                                                          |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| TypeScript, declared                                | `typescript: "^6.0.3"` in the pnpm catalog (line 16)                                                                                                                                              | `grep -n 'typescript:' pnpm-workspace.yaml`                                                                                                                                                      |
| TypeScript, installed                               | 6.0.3                                                                                                                                                                                             | `pnpm --dir tools/cli exec tsc --version`                                                                                                                                                        |
| typescript-eslint, declared                         | `^8.74.0` in `packages/config` only                                                                                                                                                               | `grep -n 'typescript-eslint' packages/config/package.json`                                                                                                                                       |
| typescript-eslint, installed                        | 8.74.0                                                                                                                                                                                            | `pnpm --dir packages/config exec node -p "require('typescript-eslint/package.json').version"`                                                                                                    |
| ESLint, declared                                    | `^10.16.0` in `packages/config`                                                                                                                                                                   | `grep -n '"eslint"' packages/config/package.json`                                                                                                                                                |
| Compiler flags in `base.json`                       | `strict`, `noUncheckedIndexedAccess`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`, `noImplicitOverride`, `verbatimModuleSyntax`, `isolatedModules`, `skipLibCheck: true` | `cat packages/config/typescript/base.json`                                                                                                                                                       |
| Flags not set anywhere                              | `noImplicitReturns`, `exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature`                                                                                                           | `grep -rnE 'noImplicitReturns\|exactOptionalPropertyTypes\|noPropertyAccessFromIndexSignature' --include='tsconfig*.json' --exclude-dir=node_modules --exclude-dir=.claude .` (exit 1, no match) |
| tsconfig files that override a strictness flag      | 1: `infrastructure/pulumi` sets `verbatimModuleSyntax: false` and `noUnusedLocals: false`                                                                                                         | `grep -rnE '"(strict\|noUnused[A-Za-z]+\|verbatimModuleSyntax\|noImplicitAny)"' --include='tsconfig*.json' --exclude-dir=node_modules --exclude-dir=.claude .`                                   |
| Base ESLint preset                                  | `tseslint.configs.recommended` (not type-checked) plus `no-unused-vars`, `consistent-type-imports`, `no-param-reassign`, `no-console`                                                             | `sed -n 1,25p packages/config/eslint/base.js`                                                                                                                                                    |
| Type-aware rules in the node preset (`src/**/*.ts`) | `no-floating-promises`, `no-misused-promises` (tests included); `no-unnecessary-type-assertion` (tests excluded)                                                                                  | `grep -n 'typescript-eslint/' packages/config/eslint/node.js`                                                                                                                                    |
| Type-aware rules in the react preset                | none; `no-explicit-any` is `warn` in test files                                                                                                                                                   | `grep -n 'typescript-eslint/' packages/config/eslint/react.js`                                                                                                                                   |
| Type-aware rule outside a preset                    | `no-floating-promises` on hospitality `e2e/**` only                                                                                                                                               | `grep -n 'no-floating-promises' apps/hospitality/eslint.config.js`                                                                                                                               |

The issue's starting facts are right for the compiler flags, but the lint side is further along than the issue says: the node preset already enforces three type-checked rules for five packages. The gap is every other package.

### Which preset each package lints with

| Preset                                                | Packages                                                                                                                                                    | Type-aware rules enforced today                                                |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `eslint/node`                                         | `services/agent`, `services/reservations`, `services/users`, `packages/agent-core`, `tools/cli`                                                             | `no-floating-promises`, `no-misused-promises`, `no-unnecessary-type-assertion` |
| `eslint/react`                                        | `apps/hospitality`, `apps/marketing`, `apps/rialto-web`, `apps/gen`, `packages/rialto`, `packages/auth`, `packages/hospitality-sidenav`                     | none (hospitality: floating promises in `e2e/**` only)                         |
| `eslint/base`                                         | `apps/shell`, `packages/availability`, `packages/cancellation-policy`, `packages/api-client`, `packages/types`, `packages/site-nav`, `tools/route-contract` | none                                                                           |
| No package config, lints against the repo-root config | `packages/database`, `packages/gh-client`, `packages/sentry`, `packages/service-bootstrap`, `packages/ui-quality-capture`                                   | none (the root config is `base`)                                               |
| No `lint` script                                      | `packages/rialto-catalog`, `packages/rialto-plugin`, `packages/config`                                                                                      | not linted by `pnpm lint`                                                      |

Commands: `grep -H 'eslint/' packages/*/eslint.config.js tools/*/eslint.config.js apps/*/eslint.config.js services/*/eslint.config.js`; `ls packages/*/eslint.config.js`; `grep -L '"lint"' packages/*/package.json`. `packages/service-bootstrap` is the shared Fastify bootstrap, so the node preset's promise rules do not reach it. `infrastructure/pulumi` lints with `eslint *.ts` against the root config; `tests/smoke` has its own config and was not inspected.

CI runs lint through turbo, cached per package: `pnpm turbo run lint typecheck --continue` (`.github/workflows/ci.yml`, run `grep -n 'turbo run lint typecheck' .github/workflows/ci.yml`).

### Escape-hatch counts per package

Command: `node count-ts-escapes.mjs <repo-root>` ([script](#count-ts-escapesmjs)). It parses every `.ts`/`.tsx` under each workspace package's `src/`, `e2e/` and root (skipping `.d.ts`, `dist`, `generated`, `node_modules`) with the TypeScript compiler API, so the counts are syntax nodes, not text matches. "prod" means not a test, spec, `__tests__` or `e2e/` file. `as` excludes `as const`. `ts-ignore` / `ts-expect-error` are comment text matches. The workspace's JS packages (`scripts`, `infrastructure/worker`, `plugins/acmm`) are not counted.

| package                      | files | any prod | any test | as prod | as test | ! prod | ! test | ts-ignore | ts-expect-error |
| ---------------------------- | ----- | -------- | -------- | ------- | ------- | ------ | ------ | --------- | --------------- |
| apps/gen                     | 119   | 0        | 0        | 30      | 123     | 1      | 48     | 0         | 0               |
| apps/hospitality             | 1498  | 0        | 143      | 262     | 1432    | 96     | 1054   | 0         | 1               |
| apps/marketing               | 125   | 0        | 40       | 13      | 64      | 22     | 39     | 0         | 0               |
| apps/rialto-web              | 396   | 0        | 0        | 79      | 72      | 16     | 253    | 0         | 0               |
| apps/shell                   | 24    | 0        | 0        | 0       | 32      | 0      | 3      | 0         | 0               |
| services/agent               | 230   | 0        | 5        | 151     | 914     | 63     | 704    | 0         | 0               |
| services/reservations        | 624   | 0        | 60       | 280     | 2428    | 99     | 645    | 0         | 10              |
| services/users               | 19    | 0        | 5        | 5       | 70      | 0      | 7      | 0         | 0               |
| packages/agent-core          | 216   | 0        | 6        | 44      | 329     | 7      | 318    | 0         | 0               |
| packages/api-client          | 57    | 0        | 0        | 23      | 152     | 0      | 204    | 0         | 4               |
| packages/auth                | 33    | 0        | 0        | 13      | 32      | 0      | 10     | 0         | 0               |
| packages/availability        | 62    | 0        | 0        | 14      | 26      | 4      | 27     | 0         | 0               |
| packages/cancellation-policy | 6     | 0        | 0        | 0       | 0       | 0      | 0      | 0         | 0               |
| packages/config              | 1     | 0        | 0        | 0       | 0       | 0      | 0      | 0         | 0               |
| packages/database            | 11    | 0        | 0        | 5       | 65      | 0      | 13     | 0         | 0               |
| packages/gh-client           | 40    | 0        | 0        | 35      | 20      | 0      | 33     | 0         | 0               |
| packages/hospitality-sidenav | 16    | 0        | 0        | 0       | 10      | 0      | 0      | 0         | 3               |
| packages/rialto              | 916   | 1        | 0        | 129     | 382     | 62     | 351    | 0         | 3               |
| packages/rialto-catalog      | 25    | 29       | 0        | 27      | 22      | 0      | 10     | 0         | 0               |
| packages/sentry              | 14    | 0        | 0        | 11      | 31      | 0      | 0      | 0         | 0               |
| packages/service-bootstrap   | 55    | 0        | 0        | 7       | 125     | 1      | 18     | 0         | 1               |
| packages/site-nav            | 4     | 0        | 0        | 0       | 0       | 0      | 0      | 0         | 0               |
| packages/types               | 139   | 0        | 0        | 13      | 71      | 1      | 6      | 0         | 32              |
| packages/ui-quality-capture  | 3     | 2        | 0        | 4       | 6       | 0      | 1      | 0         | 0               |
| tools/cli                    | 56    | 0        | 2        | 29      | 91      | 6      | 18     | 0         | 0               |
| tools/route-contract         | 17    | 0        | 0        | 25      | 3       | 0      | 0      | 0         | 2               |
| tests/smoke                  | 2     | 0        | 0        | 0       | 1       | 0      | 0      | 0         | 0               |
| infrastructure/pulumi        | 6     | 0        | 9        | 0       | 33      | 0      | 43     | 0         | 0               |
| **total**                    | 4714  | 32       | 270      | 1199    | 6534    | 378    | 3805   | 0         | 56              |

Reading it: 32 production `any` keywords, 29 of them in `packages/rialto-catalog`, which has no `lint` script (so `no-explicit-any` never runs there); the other three carry `eslint-disable-next-line` comments (`grep -rln 'eslint-disable.*no-explicit-any' apps services packages tools --include='*.ts' --include='*.tsx' --exclude-dir=node_modules --exclude-dir=dist | wc -l` = 49 files hold such a comment). `@ts-ignore` appears nowhere. The 56 `@ts-expect-error` comments are concentrated in `packages/types` (32).

### Candidate compiler flags: errors if enabled today

Command: `node count-tsc-flags.mjs <repo-root>` ([script](#count-tsc-flagsmjs)). For each package it runs `tsc --noEmit -p tsconfig.test.json` (or `tsconfig.json` where there is no test config) once as-is and once per candidate flag, and reports the added `error TS` lines as production/test. Baseline is 0/0 everywhere, so the numbers are the cost of each flag. `packages/rialto-plugin`, `packages/config` and `packages/cancellation-policy` have zero for every flag.

| package                      | config             | baseline (prod/test) | noImplicitReturns (prod/test) | exactOptionalPropertyTypes (prod/test) | noPropertyAccessFromIndexSignature (prod/test) |
| ---------------------------- | ------------------ | -------------------- | ----------------------------- | -------------------------------------- | ---------------------------------------------- |
| apps/gen                     | tsconfig.json      | 0/0                  | 0/0                           | 101/0                                  | 266/87                                         |
| apps/hospitality             | tsconfig.test.json | 0/0                  | 0/0                           | 371/34                                 | 1876/174                                       |
| apps/marketing               | tsconfig.json      | 0/0                  | 0/0                           | 107/0                                  | 807/91                                         |
| apps/rialto-web              | tsconfig.json      | 0/0                  | 0/0                           | 83/2                                   | 727/82                                         |
| apps/shell                   | tsconfig.json      | 0/0                  | 0/0                           | 1/4                                    | 1/49                                           |
| services/agent               | tsconfig.json      | 0/0                  | 0/4                           | 144/11                                 | 247/528                                        |
| services/reservations        | tsconfig.json      | 0/0                  | 0/0                           | 104/47                                 | 167/385                                        |
| services/users               | tsconfig.json      | 0/0                  | 0/0                           | 9/0                                    | 60/15                                          |
| packages/agent-core          | tsconfig.test.json | 0/0                  | 0/0                           | 106/8                                  | 12/5                                           |
| packages/api-client          | tsconfig.test.json | 0/0                  | 0/0                           | 55/1                                   | 8/20                                           |
| packages/auth                | tsconfig.test.json | 0/0                  | 0/0                           | 5/0                                    | 19/55                                          |
| packages/availability        | tsconfig.test.json | 0/0                  | 0/0                           | 3/2                                    | 34/7                                           |
| packages/cancellation-policy | tsconfig.test.json | 0/0                  | 0/0                           | 0/0                                    | 0/0                                            |
| packages/config              | tsconfig.json      | 0/0                  | 0/0                           | 0/0                                    | 0/0                                            |
| packages/database            | tsconfig.test.json | 0/0                  | 0/0                           | 0/1                                    | 4/26                                           |
| packages/gh-client           | tsconfig.test.json | 0/0                  | 0/0                           | 5/0                                    | 5/13                                           |
| packages/hospitality-sidenav | tsconfig.test.json | 0/0                  | 0/0                           | 0/0                                    | 18/0                                           |
| packages/rialto              | tsconfig.test.json | 0/0                  | 0/0                           | 2/0                                    | 2/1                                            |
| packages/rialto-catalog      | tsconfig.test.json | 0/0                  | 0/0                           | 4/0                                    | 6/0                                            |
| packages/rialto-plugin       | tsconfig.json      | 0/0                  | 0/0                           | 0/0                                    | 0/0                                            |
| packages/sentry              | tsconfig.json      | 0/0                  | 0/0                           | 1/0                                    | 8/57                                           |
| packages/service-bootstrap   | tsconfig.test.json | 0/0                  | 0/0                           | 8/2                                    | 57/203                                         |
| packages/site-nav            | tsconfig.test.json | 0/0                  | 0/0                           | 0/0                                    | 0/0                                            |
| packages/types               | tsconfig.test.json | 0/0                  | 0/0                           | 0/3                                    | 1/52                                           |
| packages/ui-quality-capture  | tsconfig.test.json | 0/0                  | 0/0                           | 0/1                                    | 1/0                                            |
| tools/cli                    | tsconfig.json      | 0/0                  | 0/0                           | 113/0                                  | 20/30                                          |
| tools/route-contract         | tsconfig.json      | 0/0                  | 0/0                           | 237/0                                  | 321/1                                          |
| tests/smoke                  | tsconfig.json      | 0/0                  | 0/0                           | 0/0                                    | 1/2                                            |
| infrastructure/pulumi        | tsconfig.json      | 0/0                  | 0/0                           | 0/0                                    | 0/49                                           |

### Candidate lint rules: violations if enabled today

Command: `node run-lint-all.mjs <repo-root>` ([script](#run-lint-allmjs), calls `count-lint-rules.mjs`, [script](#count-lint-rulesmjs)). Each package is linted over `src/` (plus `e2e/` where its `lint` script covers it) with its own config, then every rule below is forced to `error` with `parserOptions.project` pointed at the package's tsconfig files. Cells are production/test violations. Rules the node preset already enforces (`no-floating-promises`, `no-misused-promises` and `no-unnecessary-type-assertion` for production files) therefore show 0 production hits in the five node-tier packages, which is the check that the method agrees with CI. `packages/rialto` reports 125 fatal parse errors: its `*.stories.tsx` files belong to no tsconfig, so its counts exclude stories. `(root cfg)` marks a package linted with the repo-root config.

| package                                | no-floating-promises | no-misused-promises | no-unsafe-assignment | no-unsafe-argument | no-unsafe-call | no-unsafe-member-access | no-unsafe-return | no-non-null-assertion | no-unnecessary-type-assertion | await-thenable | other messages |
| -------------------------------------- | -------------------- | ------------------- | -------------------- | ------------------ | -------------- | ----------------------- | ---------------- | --------------------- | ----------------------------- | -------------- | -------------- |
| apps/gen                               | 0/0                  | 4/0                 | 1/6                  | 0/0                | 0/0            | 0/10                    | 0/4              | 1/48                  | 3/14                          | 0/0            | 0 fatal        |
| apps/hospitality                       | 28/6                 | 83/8                | 32/343               | 1/49               | 0/57           | 1/443                   | 0/72             | 96/1054               | 22/266                        | 0/2            | 0 fatal        |
| apps/marketing                         | 0/0                  | 1/9                 | 6/26                 | 1/0                | 1/5            | 4/11                    | 0/1              | 22/39                 | 1/7                           | 0/0            | 0 fatal        |
| apps/rialto-web                        | 8/0                  | 25/9                | 1/12                 | 0/0                | 1/4            | 0/11                    | 0/1              | 15/251                | 9/23                          | 0/0            | 0 fatal        |
| apps/shell                             | 0/0                  | 0/0                 | 0/0                  | 0/0                | 0/1            | 0/0                     | 0/0              | 0/3                   | 0/0                           | 0/0            | 0 fatal        |
| services/agent                         | 0/0                  | 0/0                 | 1/757                | 0/8                | 0/4            | 0/58                    | 3/57             | 63/704                | 0/54                          | 0/0            | 0 fatal        |
| services/reservations                  | 0/0                  | 0/0                 | 4/497                | 2/23               | 2/13           | 17/693                  | 3/35             | 99/645                | 0/560                         | 0/16           | 0 fatal        |
| services/users                         | 0/0                  | 0/0                 | 0/33                 | 0/11               | 0/0            | 0/45                    | 0/3              | 0/7                   | 0/51                          | 0/0            | 0 fatal        |
| packages/agent-core                    | 0/0                  | 0/0                 | 2/42                 | 0/0                | 0/3            | 0/24                    | 0/4              | 7/318                 | 0/64                          | 0/0            | 0 fatal        |
| packages/api-client                    | 0/0                  | 0/0                 | 2/3                  | 0/0                | 0/0            | 0/2                     | 0/4              | 0/204                 | 5/4                           | 0/0            | 0 fatal        |
| packages/auth                          | 1/6                  | 0/0                 | 0/11                 | 0/0                | 0/0            | 0/28                    | 0/4              | 0/10                  | 2/0                           | 0/0            | 0 fatal        |
| packages/availability                  | 0/0                  | 0/0                 | 0/2                  | 0/0                | 0/0            | 0/2                     | 0/0              | 4/27                  | 1/10                          | 0/0            | 0 fatal        |
| packages/cancellation-policy           | 0/0                  | 0/0                 | 0/0                  | 0/0                | 0/0            | 0/0                     | 0/0              | 0/0                   | 0/0                           | 0/0            | 0 fatal        |
| packages/database (root cfg)           | 0/0                  | 0/0                 | 0/5                  | 0/0                | 0/0            | 0/5                     | 0/1              | 0/13                  | 0/1                           | 0/0            | 0 fatal        |
| packages/gh-client (root cfg)          | 0/0                  | 0/0                 | 0/5                  | 1/6                | 0/0            | 0/36                    | 0/6              | 0/33                  | 6/2                           | 0/0            | 0 fatal        |
| packages/hospitality-sidenav           | 0/0                  | 0/0                 | 0/0                  | 0/0                | 0/0            | 0/0                     | 0/0              | 0/0                   | 0/0                           | 0/0            | 0 fatal        |
| packages/rialto                        | 4/24                 | 1/0                 | 0/13                 | 0/0                | 0/2            | 0/15                    | 0/3              | 52/351                | 16/42                         | 0/2            | 125 fatal      |
| packages/sentry (root cfg)             | 0/0                  | 0/0                 | 0/10                 | 0/1                | 0/4            | 0/20                    | 0/0              | 0/0                   | 0/1                           | 0/0            | 0 fatal        |
| packages/service-bootstrap (root cfg)  | 0/0                  | 2/0                 | 0/40                 | 0/1                | 0/0            | 0/54                    | 1/3              | 1/18                  | 1/5                           | 0/6            | 0 fatal        |
| packages/site-nav                      | 0/0                  | 0/0                 | 0/0                  | 0/0                | 0/0            | 0/0                     | 0/0              | 0/0                   | 0/0                           | 0/0            | 0 fatal        |
| packages/types                         | 0/0                  | 0/0                 | 0/3                  | 0/0                | 0/0            | 0/0                     | 4/0              | 1/6                   | 3/0                           | 0/0            | 0 fatal        |
| packages/ui-quality-capture (root cfg) | 0/0                  | 0/0                 | 0/0                  | 0/0                | 0/0            | 0/0                     | 0/0              | 0/1                   | 1/1                           | 0/0            | 0 fatal        |
| tools/cli                              | 0/0                  | 0/0                 | 6/102                | 6/5                | 0/190          | 20/231                  | 0/14             | 6/18                  | 0/12                          | 0/0            | 0 fatal        |
| tools/route-contract                   | 0/0                  | 0/0                 | 2/0                  | 0/0                | 0/0            | 0/0                     | 0/0              | 0/0                   | 4/0                           | 0/0            | 0 fatal        |

Totals across all rows (command: `python3 -I sum.py <table>`, a ten-line column summer): see the next table.

| Rule                            | Production |  Test | In `recommended-type-checked`                | Enforced today                       |
| ------------------------------- | ---------: | ----: | -------------------------------------------- | ------------------------------------ |
| `no-floating-promises`          |         41 |    36 | yes                                          | node preset `src`; hospitality `e2e` |
| `no-misused-promises`           |        116 |    26 | yes                                          | node preset `src`                    |
| `no-unsafe-assignment`          |         57 | 1,910 | yes                                          | no                                   |
| `no-unsafe-argument`            |         11 |   104 | yes                                          | no                                   |
| `no-unsafe-call`                |          4 |   283 | yes (not individually fetched; not verified) | no                                   |
| `no-unsafe-member-access`       |         42 | 1,688 | yes (not individually fetched; not verified) | no                                   |
| `no-unsafe-return`              |         11 |   212 | yes (not individually fetched; not verified) | no                                   |
| `no-non-null-assertion`         |        367 | 3,750 | no, `strict` only                            | no                                   |
| `no-unnecessary-type-assertion` |         74 | 1,117 | yes (not individually fetched; not verified) | node preset `src` non-test           |
| `await-thenable`                |          0 |    26 | yes (not individually fetched; not verified) | no                                   |

Two further counts feed the next issues. `no-misused-promises` is mostly `onClick={async () => ...}` style attributes: with `checksVoidReturn: { attributes: false }`, `apps/hospitality` production hits drop from 111 (28 floating plus 83 misused) to 38 (28 plus 10). Command: `node list-floating.mjs apps/hospitality noattr | wc -l` ([script](#list-floatingmjs)) against `node list-floating.mjs apps/hospitality | wc -l`. And the 28 floating promises in hospitality sit in 13 files, including `useBookingFlow.ts` (3, the guest booking flow), `useTimelineData.ts` (2), `useGuestDirectory.ts` (4), `useFloorPlans.ts` (5) and `SettingsPage.tsx` (1) (`node list-floating.mjs apps/hospitality | grep floating | cut -d: -f1 | sort | uniq -c`).

### Cost of type-aware lint on CI time

Command: `node time-lint.mjs <pkg-dir> base|typed` ([script](#time-lintmjs)), wall time of `ESLint.lintFiles(["src/"])` on `apps/hospitality` (1,347 files) on a developer laptop, with the three typed rules `no-floating-promises`, `no-misused-promises`, `no-unsafe-assignment`.

| Mode                                                     |      Wall time |
| -------------------------------------------------------- | -------------: |
| Package config as-is                                     | 25.4 s, 25.7 s |
| Plus three typed rules, `project` = `tsconfig.test.json` | 83.8 s, 71.6 s |

Two samples each (first run, then the end-of-change re-run), so read it as order of magnitude: typed linting roughly tripled (2.8x to 3.3x) lint time for the largest app. This matches the typescript-eslint performance page, which says typed linting is generally as slow as type checking the same project (https://typescript-eslint.io/troubleshooting/typed-linting/performance/). Two cautions for the follow-up: (1) turbo caches `lint` per package, so the cost lands only on packages whose inputs changed; (2) a first attempt with `projectService: true` on hospitality did not finish within ten minutes, likely because that package's `tsconfig.json` excludes test files, so each excluded test file falls back to a default project (cause not isolated). The recommended block below therefore ignores test files so `projectService` only sees files its tsconfig includes. That combination was not measured; the follow-up issue must measure it before merge. The node preset's own comment records "no lint wall-time increase" for its three rules on five packages (`packages/config/eslint/node.js`, issue #3402 as cited there; not re-measured).

## Research

Sources, each fetched 2026-12-13:

- typescript-eslint shared configs: https://typescript-eslint.io/users/configs/ — `recommended-type-checked` is `recommended` plus extra recommended rules that need type information; `strict-type-checked` is the stricter, more opinionated tier; projects with typed linting are advised to start from `recommended-type-checked`.
- typescript-eslint rule pages: https://typescript-eslint.io/rules/no-floating-promises/ , https://typescript-eslint.io/rules/no-misused-promises/ , https://typescript-eslint.io/rules/no-unsafe-assignment/ , https://typescript-eslint.io/rules/no-unsafe-argument/ (all four are in `recommended-type-checked` and require type information); https://typescript-eslint.io/rules/no-non-null-assertion/ (in `strict`, not `recommended`); https://typescript-eslint.io/rules/ban-ts-comment/ (in `recommended`).
- typescript-eslint performance: https://typescript-eslint.io/troubleshooting/typed-linting/performance/ — typed linting is generally as slow as type checking; project references with the project service can help.
- TypeScript tsconfig reference: https://www.typescriptlang.org/tsconfig/noImplicitReturns.html (checks every code path returns a value), https://www.typescriptlang.org/tsconfig/exactOptionalPropertyTypes.html (an optional property may not be assigned `undefined` unless the type says so), https://www.typescriptlang.org/tsconfig/noPropertyAccessFromIndexSignature.html (index-signature members must use bracket access).

| Candidate                                                       | Verdict                                                 | Reason (with this repo's count)                                                                                                                                                                                                    | Source                                  |
| --------------------------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `noImplicitReturns`                                             | Adopt, first flag                                       | Zero production errors, 4 test errors, all in `services/agent`. A function that falls off the end of one branch returns `undefined` silently; enabling it costs nothing to turn on once the 4 are fixed.                           | TS `noImplicitReturns`                  |
| `no-floating-promises` (react tier, prod)                       | Adopt, first rule                                       | 41 production hits (hospitality 28, rialto-web 8, rialto 4, auth 1) against 0 in the packages that already enforce it. A dropped promise in booking or settings code fails with no error shown to the guest or the host.           | rule page; configs page                 |
| `no-misused-promises`                                           | Adopt second, with `checksVoidReturn.attributes: false` | 116 production hits raw, 108 of them in hospitality (83) and rialto-web (25). The attribute check is the noisy part (hospitality 83 to 10). Keep the conditional and spread checks.                                                | rule page                               |
| `no-unsafe-assignment` / `-argument`                            | Defer                                                   | 57 + 11 production hits but 1,910 + 104 in tests; tests are where untyped mocks live. Enable for production files only, after the two promise rules.                                                                               | rule pages                              |
| `no-unsafe-call`, `-member-access`, `-return`, `await-thenable` | Defer                                                   | 4 + 42 + 11 + 0 production hits, 283 + 1,688 + 212 + 26 in tests. Same production-only scoping as above; `await-thenable` is cheap (0 production) and can ride with the promise rules.                                             | configs page                            |
| `no-non-null-assertion`                                         | Reject for now                                          | 367 production and 3,750 test uses. The rule is in `strict`, not `recommended`, so the vendor does not default it on; the volume is a rewrite, and `noUncheckedIndexedAccess` already forces many of these.                        | rule page                               |
| `ban-ts-comment`                                                | Already on                                              | Part of `recommended`, so the base preset has it. 0 `@ts-ignore`, 56 `@ts-expect-error`. Nothing to add.                                                                                                                           | rule page                               |
| `exactOptionalPropertyTypes`                                    | Reject                                                  | 1,459 production and 116 test errors in total. Each needs a type or call-site change, and the repo already has `strict` null checks. Revisit per package for `availability` and `cancellation-policy` (3 and 0 production errors). | TS `exactOptionalPropertyTypes`         |
| `noPropertyAccessFromIndexSignature`                            | Reject                                                  | 4,668 production and 1,932 test errors. The TypeScript page describes the flag's goal as signalling, in the calling syntax, how certain you are that a property exists; that is intent, not a defect class. Not worth the churn.   | TS `noPropertyAccessFromIndexSignature` |
| `recommendedTypeChecked` wholesale                              | Reject for now                                          | Pulls in every row above at once (723 production hits summed over the ten rows) and, with only three of the rules, roughly tripled lint time on the largest app. Adopt rule by rule.                                               | configs page; performance page          |
| `strictTypeChecked`                                             | Reject                                                  | The vendor recommends it only when most contributors are comfortable with typescript-eslint; the stricter tier adds rules this repo has not measured.                                                                              | configs page                            |

## Recommendation

1. First compiler flag: `noImplicitReturns` in `packages/config/typescript/base.json`, after fixing the 4 test-file errors in `services/agent` (`node count-tsc-flags.mjs <repo-root> services/agent` prints the count, `0/4`).
2. First lint rule: `@typescript-eslint/no-floating-promises` for production files of every package on the react preset. It has the lowest production count of any rule that matters to guests (41, with the 28 in hospitality fixable by `void`, `await` or `.catch`) and the highest booking impact of the unenforced rules: the hits include the guest booking flow (`useBookingFlow.ts`), timeline data (`useTimelineData.ts`) and settings (`SettingsPage.tsx`), where a rejected promise is dropped without handling. Exact edit, in `packages/config/eslint/react.js`, as a new block after the test-file override at line 99:

```js
  {
    // Type-checked promise safety for browser code (#12073 audit: 41 production
    // hits). Production files only: test files are excluded from several package
    // tsconfig.json files, which would send each one to a default project.
    files: ["**/src/**/*.{ts,tsx}"],
    ignores: [
      "**/*.test.{ts,tsx}",
      "**/*.spec.{ts,tsx}",
      "**/*.stories.tsx",
      "**/generated/**",
    ],
    languageOptions: {
      parserOptions: { projectService: true },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
    },
  },
```

3. Second: `no-misused-promises` with `{ checksVoidReturn: { attributes: false } }` in the same block, then bring the six packages that lint against the repo-root config (`packages/service-bootstrap` first, it is the shared server bootstrap with 2 production `no-misused-promises` hits) onto the node preset.
4. The follow-up issue must measure `projectService` lint time on `apps/hospitality` before merging, since the only timing here used an explicit `project` list.

## Re-run check

The six scripts in the Appendix were extracted from this document into an empty temp directory (the fenced block under each `###` heading, written to a file of that name) and run from there against `origin/main` at `94a6f10fa`. Results against the tables above:

- `count-ts-escapes.mjs`: output identical to the table, including 32 production `any` of which 29 are in `packages/rialto-catalog`.
- `count-tsc-flags.mjs`: all 29 rows identical, including `services/agent` `noImplicitReturns` 0 production / 4 test and totals 0/4, 1,459/116, 4,668/1,932.
- `run-lint-all.mjs` (with `count-lint-rules.mjs` beside it, summed with `sum.py`): all 24 rows identical, including `no-floating-promises` 41 production / 36 test and `apps/hospitality` 28 production.
- `list-floating.mjs apps/hospitality | wc -l`: 111; with `noattr`: 38, of which 28 are `no-floating-promises` (so 83 to 10 misused).
- `time-lint.mjs apps/hospitality`: 25.1 s as-is and 67.2 s typed in this run, against 25.4 s / 83.8 s and 25.7 s / 71.6 s before. Timings are the only numbers that moved, and they vary by run.
- The `grep` and `ls` commands of the version and preset tables were run directly from the repo and match.

## Appendix: counting scripts

Save each file under the name in its heading, in one scratch directory outside the repo, and run with `node <name> <repo-root>`. They read the repo; they write nothing.

### count-ts-escapes.mjs

```js
// Usage: node count-ts-escapes.mjs <repo-root>
// Per workspace package: counts AST-accurate `any`, `as` casts (excl. `as const`),
// non-null assertions, @ts-ignore and @ts-expect-error comments in src/ and e2e/.
import { createRequire } from "node:module";
import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.argv[2];
const ts = createRequire(join(root, "tools/cli/package.json"))("typescript");
const groups = ["apps", "services", "packages", "tools", "tests"];
const extra = ["infrastructure/pulumi", "infrastructure/worker", "plugins/acmm", "scripts"];
const pkgs = [
  ...groups.flatMap((g) =>
    existsSync(join(root, g))
      ? readdirSync(join(root, g))
          .map((d) => join(g, d))
          .filter((p) => existsSync(join(root, p, "package.json")))
      : []
  ),
  ...extra.filter((p) => existsSync(join(root, p, "package.json"))),
];

function walk(dir, out) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", "dist", "generated", ".turbo"].includes(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name) && !e.name.endsWith(".d.ts")) out.push(p);
  }
}
const isTest = (f) => /\.(test|spec)\.(ts|tsx)$/.test(f) || /__tests__|\/e2e\//.test(f);

const rows = [];
for (const pkg of pkgs) {
  const files = [];
  for (const sub of ["src", "e2e", "."]) {
    const d = sub === "." ? join(root, pkg) : join(root, pkg, sub);
    if (!existsSync(d) || !statSync(d).isDirectory()) continue;
    if (sub === ".") {
      for (const e of readdirSync(d, { withFileTypes: true }))
        if (e.isFile() && /\.(ts|tsx)$/.test(e.name) && !e.name.endsWith(".d.ts"))
          files.push(join(d, e.name));
    } else walk(d, files);
  }
  const c = {
    prodAny: 0,
    prodAs: 0,
    prodNonNull: 0,
    testAny: 0,
    testAs: 0,
    testNonNull: 0,
    ignore: 0,
    expectError: 0,
    files: 0,
  };
  for (const f of new Set(files)) {
    const text = readFileSync(f, "utf8");
    const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true);
    const t = isTest(relative(root, f)) ? "test" : "prod";
    const k = (n) => (t === "prod" ? "prod" + n : "test" + n);
    c.files++;
    const visit = (n) => {
      if (n.kind === ts.SyntaxKind.AnyKeyword) c[k("Any")]++;
      else if (ts.isAsExpression(n) || ts.isTypeAssertionExpression(n)) {
        const ty = n.type;
        const isConst = ts.isTypeReferenceNode(ty) && ty.typeName.getText() === "const";
        if (!isConst) c[k("As")]++;
      } else if (n.kind === ts.SyntaxKind.NonNullExpression) c[k("NonNull")]++;
      ts.forEachChild(n, visit);
    };
    visit(sf);
    c.ignore += (text.match(/@ts-ignore/g) ?? []).length;
    c.expectError += (text.match(/@ts-expect-error/g) ?? []).length;
  }
  if (c.files > 0) rows.push({ pkg, ...c });
}
console.log(
  "| package | files | any prod | any test | as prod | as test | ! prod | ! test | ts-ignore | ts-expect-error |"
);
console.log("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
const tot = {};
for (const r of rows) {
  console.log(
    `| ${r.pkg} | ${r.files} | ${r.prodAny} | ${r.testAny} | ${r.prodAs} | ${r.testAs} | ${r.prodNonNull} | ${r.testNonNull} | ${r.ignore} | ${r.expectError} |`
  );
  for (const [k, v] of Object.entries(r)) if (k !== "pkg") tot[k] = (tot[k] ?? 0) + v;
}
console.log(
  `| **total** | ${tot.files} | ${tot.prodAny} | ${tot.testAny} | ${tot.prodAs} | ${tot.testAs} | ${tot.prodNonNull} | ${tot.testNonNull} | ${tot.ignore} | ${tot.expectError} |`
);
```

### count-tsc-flags.mjs

```js
// Usage: node count-tsc-flags.mjs <repo-root> [pkg-filter]
// For each workspace package, runs `tsc --noEmit -p <tsconfig.test.json|tsconfig.json>` with one
// candidate flag turned on and counts `error TS` lines, split prod/test by file path.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2];
const filter = process.argv[3];
const flags = [
  "noImplicitReturns",
  "exactOptionalPropertyTypes",
  "noPropertyAccessFromIndexSignature",
];
const groups = ["apps", "services", "packages", "tools", "tests"];
const pkgs = [
  ...groups.flatMap((g) =>
    existsSync(join(root, g)) ? readdirSync(join(root, g)).map((d) => join(g, d)) : []
  ),
  "infrastructure/pulumi",
]
  .filter(
    (p) => existsSync(join(root, p, "tsconfig.json")) && existsSync(join(root, p, "package.json"))
  )
  .filter((p) => !filter || p.includes(filter));

const isTest = (f) => /\.(test|spec)\.(ts|tsx)\b|__tests__|\/e2e\//.test(f);
const tscBin = join(root, "tools/cli/node_modules/.bin/tsc");

function run(pkg, cfg, flag) {
  const args = ["-p", cfg, "--noEmit", "--pretty", "false"];
  if (flag) args.push(`--${flag}`);
  let out = "";
  try {
    out = execFileSync(tscBin, args, {
      cwd: join(root, pkg),
      encoding: "utf8",
      maxBuffer: 1 << 28,
    });
  } catch (e) {
    out = (e.stdout ?? "").toString();
  }
  const lines = out.split("\n").filter((l) => /error TS\d+/.test(l));
  return {
    prod: lines.filter((l) => !isTest(l.split("(")[0])).length,
    test: lines.filter((l) => isTest(l.split("(")[0])).length,
  };
}

console.log(
  "| package | config | baseline (prod/test) | " +
    flags.map((f) => f + " (prod/test)").join(" | ") +
    " |"
);
for (const pkg of pkgs) {
  const cfg = existsSync(join(root, pkg, "tsconfig.test.json"))
    ? "tsconfig.test.json"
    : "tsconfig.json";
  const base = run(pkg, cfg, null);
  const cells = flags.map((f) => {
    const r = run(pkg, cfg, f);
    return `${Math.max(0, r.prod - base.prod)}/${Math.max(0, r.test - base.test)}`;
  });
  console.log(`| ${pkg} | ${cfg} | ${base.prod}/${base.test} | ${cells.join(" | ")} |`);
}
```

### count-lint-rules.mjs

```js
// Usage: node count-lint-rules.mjs <repo-root> [pkg-filter]
// For each package with an eslint.config.js, lints src/ (+ e2e/ where the package lint script does)
// with the package's own config plus candidate type-aware rules, and counts violations per rule,
// split prod/test. Nothing is written to disk.
import { createRequire } from "node:module";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const root = process.argv[2];
const filter = process.argv[3];
const rules = [
  "no-floating-promises",
  "no-misused-promises",
  "no-unsafe-assignment",
  "no-unsafe-argument",
  "no-unsafe-call",
  "no-unsafe-member-access",
  "no-unsafe-return",
  "no-non-null-assertion",
  "no-unnecessary-type-assertion",
  "await-thenable",
];
const groups = ["apps", "services", "packages", "tools", "tests"];
const pkgs = groups
  .flatMap((g) =>
    existsSync(join(root, g)) ? readdirSync(join(root, g)).map((d) => join(g, d)) : []
  )
  .filter((p) => existsSync(join(root, p, "package.json")))
  .filter(
    (p) => !filter || (filter.endsWith("$") ? p === filter.slice(0, -1) : p.includes(filter))
  );
const isTest = (f) => /\.(test|spec)\.(ts|tsx)$|__tests__|\/e2e\//.test(f);

console.log("| package | " + rules.join(" | ") + " | other messages |");
for (const pkg of pkgs) {
  const cwd = join(root, pkg);
  const req = createRequire(join(cwd, "package.json"));
  const { ESLint } = req("eslint");
  const lintScript =
    JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")).scripts?.lint ?? "";
  const targets = [];
  if (/\bsrc\/|eslint \.$/.test(lintScript)) targets.push("src/");
  if (/\be2e\//.test(lintScript)) targets.push("e2e/");
  if (targets.length === 0) continue;
  const project = existsSync(join(cwd, "tsconfig.test.json"))
    ? "./tsconfig.test.json"
    : "./tsconfig.json";
  const overrideConfig = [
    {
      files: ["**/*.ts", "**/*.tsx"],
      languageOptions: {
        parserOptions: {
          projectService: false,
          project: [
            "tsconfig.json",
            "tsconfig.test.json",
            "tsconfig.e2e.json",
            "tsconfig.showcase.json",
          ]
            .filter((f) => existsSync(join(cwd, f)))
            .map((f) => "./" + f),
          tsconfigRootDir: cwd,
        },
      },
      rules: Object.fromEntries(rules.map((r) => [`@typescript-eslint/${r}`, "error"])),
    },
  ];
  // A package with no eslint.config.js lints against the root config (nearest-config lookup).
  const own = existsSync(join(cwd, "eslint.config.js"));
  const eslint = new ESLint({
    cwd,
    overrideConfig,
    ignore: true,
    ...(own ? {} : { overrideConfigFile: join(root, "eslint.config.js") }),
  });
  const results = await eslint.lintFiles(targets).catch(() => []);
  if (results.length === 0) continue;
  const c = Object.fromEntries(rules.map((r) => [r, { prod: 0, test: 0 }]));
  let other = 0;
  for (const res of results) {
    const k = isTest(res.filePath) ? "test" : "prod";
    for (const m of res.messages) {
      const id = (m.ruleId ?? "").replace("@typescript-eslint/", "");
      if (c[id]) c[id][k]++;
      else if (m.fatal) {
        other++;
        if (other === 1) console.error(pkg, res.filePath, m.message.slice(0, 200));
      }
    }
  }
  console.log(
    `| ${pkg}${own ? "" : " (root cfg)"} | ` +
      rules.map((r) => `${c[r].prod}/${c[r].test}`).join(" | ") +
      ` | ${other} fatal |`
  );
}
```

### run-lint-all.mjs

```js
// Usage: node run-lint-all.mjs <repo-root>
// Runs count-lint-rules.mjs once per package in its own process (type-aware lint of the larger
// packages exceeds the default 4 GB heap when run in one process).
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = process.argv[2];
const here = dirname(fileURLToPath(import.meta.url));
const groups = ["apps", "services", "packages", "tools", "tests"];
const pkgs = groups
  .flatMap((g) =>
    existsSync(join(root, g)) ? readdirSync(join(root, g)).map((d) => join(g, d)) : []
  )
  .filter((p) => existsSync(join(root, p, "package.json")));
let first = true;
for (const pkg of pkgs) {
  let out = "";
  try {
    out = execFileSync(
      "node",
      ["--max-old-space-size=12288", join(here, "count-lint-rules.mjs"), root, pkg + "$"],
      {
        encoding: "utf8",
        maxBuffer: 1 << 28,
        stdio: ["ignore", "pipe", "pipe"],
      }
    );
  } catch (e) {
    out = `| ${pkg} | FAILED (${e.status}) |\n`;
  }
  const lines = out.trim().split("\n");
  console.log(first ? lines.join("\n") : lines.slice(1).join("\n"));
  first = false;
}
```

### list-floating.mjs

```js
// Usage: node list-floating.mjs <pkg-dir>
// Lists production-file locations of no-floating-promises / no-misused-promises hits (file:line, rule).
import { createRequire } from "node:module";
import { join, relative } from "node:path";

const cwd = process.argv[2];
const { ESLint } = createRequire(join(cwd, "package.json"))("eslint");
const eslint = new ESLint({
  cwd,
  overrideConfig: [
    {
      files: ["**/*.ts", "**/*.tsx"],
      languageOptions: {
        parserOptions: {
          projectService: false,
          project: ["./tsconfig.test.json"],
          tsconfigRootDir: cwd,
        },
      },
      rules: {
        "@typescript-eslint/no-floating-promises": "error",
        "@typescript-eslint/no-misused-promises":
          process.argv[3] === "noattr"
            ? ["error", { checksVoidReturn: { attributes: false } }]
            : "error",
      },
    },
  ],
});
for (const r of await eslint.lintFiles(["src/"])) {
  if (/\.(test|spec)\.|__tests__/.test(r.filePath)) continue;
  for (const m of r.messages)
    if (m.ruleId?.includes("promises"))
      console.log(`${relative(cwd, r.filePath)}:${m.line} ${m.ruleId.split("/")[1]}`);
}
```

### time-lint.mjs

```js
// Usage: node time-lint.mjs <pkg-dir> <mode: base|typed>
// Wall time of ESLint over src/ with the package config (base) or plus three typed rules (typed).
import { createRequire } from "node:module";
import { join } from "node:path";

const cwd = process.argv[2];
const mode = process.argv[3];
const { ESLint } = createRequire(join(cwd, "package.json"))("eslint");
const overrideConfig =
  mode === "typed"
    ? [
        {
          files: ["**/*.ts", "**/*.tsx"],
          languageOptions: {
            parserOptions: {
              projectService: false,
              project: ["./tsconfig.test.json"],
              tsconfigRootDir: cwd,
            },
          },
          rules: {
            "@typescript-eslint/no-floating-promises": "error",
            "@typescript-eslint/no-misused-promises": "error",
            "@typescript-eslint/no-unsafe-assignment": "error",
          },
        },
      ]
    : undefined;
const start = performance.now();
const results = await new ESLint({ cwd, overrideConfig }).lintFiles(["src/"]);
const secs = ((performance.now() - start) / 1000).toFixed(1);
console.log(`${cwd.split("/").slice(-2).join("/")} ${mode}: ${secs}s over ${results.length} files`);
```

### sum.py

```python
import re, sys
rows = [l for l in open(sys.argv[1]).read().splitlines() if l.startswith("| ") and "---" not in l and not l.startswith("| package |")]
n = None
tot = None
for l in rows:
    cells = [c.strip() for c in l.strip("|").split("|")]
    vals = []
    for c in cells[int(sys.argv[2]):]:
        m = re.fullmatch(r"(\d+)/(\d+)", c)
        if m:
            vals.append((int(m.group(1)), int(m.group(2))))
    if tot is None:
        tot = [(0, 0)] * len(vals)
    tot = [(a[0] + b[0], a[1] + b[1]) for a, b in zip(tot, vals)]
print(" | ".join(f"{a}/{b}" for a, b in tot))
```

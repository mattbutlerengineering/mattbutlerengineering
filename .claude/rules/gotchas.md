# Known gotchas

**Still-live** traps. Read before pre-commit, release or deploy work.

> **Format:** one entry = rule, reason in a clause, issue/PR link. Narratives (measurements, run IDs, timelines) go in the PR, `docs/fixes/<slug>/` or `.claude/reflections/`. Loads every session; size budgeted by `scripts/check-instruction-budget.mjs`. Once a test pins a trap, shrink it to "pinned by `<test>`" or drop it. Pre-compression text: `git show 0e870c555:.claude/rules/gotchas.md`.
>
> **Path-scoped siblings** (load when a matching file is read): `gotchas-{pulumi,dependencies,releases,fastify,prisma,auth0-e2e,worker-shell,hooks,ci-authoring,metrics}.md`; UI traps in `ui-quality.md`.
>
> **Adding entries:** after an autonomous loop, run `/idea-to-prod:knowledge-base`'s harvest (`kb.py harvest <main checkout root> --days N`; a worktree path finds no transcripts) to propose bullets for human review.

## Pre-commit / lint

→ Hook and lint-staged traps: `gotchas-hooks.md` (`.claude/hooks/**`, `.husky/**`, `lint-staged.config.js`).

- Pre-commit runs `eslint --fix` (lint-staged) + `check-adr`. No `post-commit` or `post-checkout` hook (#6633).
- **Worktree-isolated subagent hooks run with `CLAUDE_PROJECT_DIR` = CWD = the MAIN checkout.** Bash hooks find the real tree via `hook-input.mjs cwd` + `git -C "$cwd" rev-parse --show-toplevel`; PostToolUse path hooks (`regen-dep-graph.sh`, `check-changeset.sh`) via `git -C "$(dirname "$file_path")"` (pinned by `hook-input.test.mjs`). Never read a worktree hook's silence as "nothing drifted".
- **`run-related-tests.sh` reports a failing sibling test as `additionalContext`; silence = pass _or_ no sibling test** (#8518; `run-related-tests-hook.test.mjs`).
- **`check-changeset.sh` warns on rialto published source changes without a changeset** (CI rule: `check-rialto-changeset.mjs`). Advisory (#8519), fails open: no warning is not proof CI passes.

## Pre-push / typecheck

- **Vitest does NOT typecheck; each package's `typecheck` runs `tsc` over tests via a sibling `tsconfig.test.json`** (`extends ./tsconfig.json`, `noEmit`, explicit `"exclude": []` because `exclude` is inherited). Same-basename `foo.test.ts` + `foo.test.tsx`: tsc silently drops the `.tsx`. Pinned by `scripts/__tests__/typecheck-covers-tests.test.mjs` (#6158). New test location → also widen turbo `tasks.typecheck.inputs` (per-package `inputs` start with `$TURBO_EXTENDS$`; `turbo-task-inputs.test.mjs`) or a cached green replays. App `lint` covers `e2e/**` (`app-lint-covers-e2e.test.mjs`). JS tests still uncovered.
- **`.husky/pre-push` only runs `guard-direct-push-to-main.mjs`, conditional CLI build + `pnpm regen`, and `pnpm regen --check`**; antipattern ratchet and destructive-migration check are pre-commit + CI only (#9069). `.claude/hooks/pre-push-typecheck.sh` (via `.claude/settings.json`) typechecks changed packages before any `git push` Claude runs (bypass: `SKIP_PUSH_TYPECHECK=1` or `--no-verify`). Pushing outside Claude Code, run `pnpm typecheck` yourself; `CI Gate` gates either way.
- **Worktree agents must run `pnpm typecheck` before declaring done** (after `pnpm bootstrap:worktree`, else workspace imports fail TS2307). #2 recurring CI failure.

## Build / pnpm / turbo

- Run `pnpm` from inside a package directory: turbo filter errors at the monorepo root for `test`/`typecheck`/`build`.
- Parallel `Bash` calls don't share `cd` state: use absolute paths or `pnpm --dir <abs-path>`.
- **Worktree agents must run `pnpm bootstrap:worktree` first** (frozen install + missing workspace `dist/`; no-op when done). `isolation: "worktree"` has no `node_modules`; #1 recurring CI failure. `implement-queue-worker` step 0.
- **Cloud sessions self-bootstrap**: `SessionStart` hook `scripts/cloud-session-bootstrap.mjs` installs and builds `@mbe/cli...` when `CLAUDE_CODE_REMOTE=true` and `node_modules` is missing (#8169).
- **`update-branch` can drift generated artifacts** (no regen). Fix: `pnpm build --filter @mbe/cli... && pnpm regen`, commit, push.
- **A _stale_ `agent-core/dist` silently narrows implement-queue's review gate** (#3989: `reviewersForDiff` returned `[]`). `scripts/fast-path-decision.mjs check --pr <N>` checks freshness and fails closed (no fast path, every specialist).
- **`pnpm exec mbe` fails (`Command "mbe" not found`)**: bin never linked. Use `node tools/cli/dist/index.js <cmd>` or `pnpm --filter @mbe/cli start <cmd>`.
- **An exported `new Command(...)` nobody `.addCommand()`s is unreachable, yet its unit tests pass.** Guard: `scripts/check-orphaned-cli-commands.mjs` in `repo-audit`.
- **Worktree-isolated subagents' Bash has an isolation classifier** rejecting heredocs, compound commands and ambiguous `git`/`gh`/`sed` forms (27 rejections in one worker). Prescribe up front: Write/Edit for file content (scripts in scratchpad, run as one plain `python3 <path>`); one simple command per call, absolute paths; `gh` with `--repo`. Only under `isolation: "worktree"`.
- **Committed worker worktrees are never auto-removed**: `scripts/reap-worktrees.mjs` (implement-queue Phase 4) reaps them, refusing any with an open PR or live process; its `--force` is deliberate (#3950).

## CI

→ CI-workflow and gate-authoring traps: `gotchas-ci-authoring.md` (`.github/**`, `scripts/**`, `turbo.json`, `plugins/acmm/**`).

- **GH Actions is paid; batch PRs, one commit per fix** (#10188): batch on a `--draft`, mark ready once, only after its `ci.yml` run exists (`gh run list --branch <b> --event pull_request`); a same-second ready call leaves `CI Gate` BLOCKED, fix via `update-branch` (#10282). One-push PRs open ready; never push to queued CI. Run `gh run list --limit 5` before claiming CI is broken.
- **Green-main policy:** no admin-merge through red. Main broken = top priority; emergency revert is the only exception.
- **`CI Gate` is the only required check on `main`; `main` is NOT `strict`** (measured 2026-11-28). `codecov/patch` and `Hospitality E2E` are advisory. A `BEHIND` PR is mergeable. Branch protection is repo state: re-measure (`gh api repos/.../branches/main/protection/required_status_checks`) before building on it; `scripts/main-strictness.mjs` treats any error as strict (ADR-027).
- **No merge queue on this personal-account repo** (ruleset returns `422 Invalid rule 'merge_queue'`). Use `gh pr merge <N> --auto --squash --delete-branch`; no auto-rebase. Run the review gate **before** `--auto`: GitHub then merges on green with no further gate. Dequeue: `--disable-auto`.
- **Package changes regenerate the dependency graph**: `regen-dep-graph.sh` covers Claude Code edits; otherwise `pnpm graph && pnpm generate:dep-graph` before pushing.
- **A red main run does not prove the newest merge caused it**: match each failing job to the diff before reverting (`RCA-PR-8701.md`).
- **Worktree agent PRs may target the wrong base**: verify base is `main`; else close and recreate.
- **A stale primary checkout reads clean and plausible** (`git status` compares to its own old HEAD; once 417 commits behind). For what CI runs, use `git show origin/main:<path>` and warn dispatched reviewers (`.claude/memory/corrections/2026-09-21-stale-local-checkout-misread-source.md`).
- **Cold-cache test timeouts:** `buildApp()` cold start, or a `pnpm-lock.yaml` change (cold for `@mbe/scripts`, which reads it as data, + changed packages), exceeds vitest's 5 s default (#3588). Fix: `testTimeout: 15000` in that package's `vitest.config.ts`; `scripts/` tests use `scripts/vitest.config.mjs` (`scripts-vitest-timeout.test.mjs`).
- **A workflow-level `success` can be a skipped run** (Pulumi Deploy, Deploy Services): check the job-level conclusion.
- **DO + Pulumi dual-deploy race**: every `doctl apps create-deployment` spawns a cancelled "spec updated" deployment; Pulumi spec drift can hang `pulumi up`.
- **`GITHUB_TOKEN`-authored PRs/pushes never fire `ci.yml` (anti-recursion)**: no `CI Gate`, nothing red, PR stays `BLOCKED` (#3538). Fix: `gh workflow run ci.yml --ref <branch>` (needs `permissions: actions: write`; reference `drift-fix.yml`). Dispatched check runs are invisible to `statusCheckRollup` (#4023), so `CI Gate` also publishes a **commit status** (#4025, `scripts/ci-gate-commit-status.mjs`). Verify statuses on the SHA the run executed (`gh run view <id> --json headSha`), not the PR's current head. The four `auto-merge` producers enable via `merge-queue-eligibility.mjs` and wait on the tier label (#3966, #3972, #4070); `automation-pr-rescue.yml` re-checks stale ones. `AUTOMATION_PAT` serves `reviewed-merge.yml` (`docs/SECRETS.md`). `auto-qa-tune.yml` deliberately opts out.
- **A PR with zero CI runs (`gate-missing`) is neither the token trap nor green** (#3969). `classifyCiGateStatus()` in `scripts/ci-gate-status.mjs` separates `green`/`failed`/`pending`/`gate-missing`/`gate-unattributed`; on `gate-missing`, dispatch and re-poll. Never read `fail=0 pend=0` as green without `CI Gate` = `SUCCESS`.
- **Squash subject comes from the PR title, and a just-edited title may be missed.** Always `gh pr merge <N> --squash --subject "<subject> (#<N>)" --delete-branch`. Retitle when review changes a PR's mechanism. `gh pr edit` is broken here: use `gh api -X PATCH repos/.../pulls/<N> -f title=…`.
- **GitHub's closing-keyword parser ignores negation, and squash keeps commit bodies**: "does not close #N" closes #N (#5668). Before merging a PR that must not close its issue, require `gh pr view <N> --json closingIssuesReferences --jq .closingIssuesReferences` to be `[]`.
- **pnpm-lock.yaml quote-style diffs are noise**: `git checkout -- pnpm-lock.yaml`.
- **Uncommitted `packages/rialto-catalog/src/generated-schemas.ts` edits fail drift-check**: `git checkout --` it before push.
- **Visual baselines are Linux-runner-specific: never commit macOS screenshots.** Preferred: `gh workflow run visual-baseline-regen.yml -f app=<app> [-f grep=<route>]` (opens a `needs-review` PNG PR; merge by hand). Manual source: `visual-actuals-replica-a` artifact from `visual-noise-floor.yml` (all snapshots + `provenance.json`).
- **Cloud routines cannot regenerate baselines** (no `actions: write`): label stale-baseline issues `ready-for-human` with the exact dispatch line, never `ready`. Identical pixel delta across unrelated routes = shared chrome moved.
- **Docs-only PRs skip the Build chain and Test job**: `docs-format` (`ci.yml`, #5787, #8396) runs `pnpm check:prettier`, `check-cursorrules-drift` and `check-instruction-budget`; add any other markdown guard there. `gh run rerun --failed` reuses the old merge SHA; use `PUT .../pulls/<N>/update-branch` for a fresh merge ref. `check:prettier` covers `.claude/**/*.md`.

## Metrics / staleness detection

→ `gotchas-metrics.md` (`scripts/**` and workflows).

## Pulumi / R2 state backend

→ `gotchas-pulumi.md` (`infrastructure/pulumi/**` and Pulumi workflows). Cross-cutting, kept here: **pin every tool a deploy workflow uses to an exact version, with a test** (runner images bump preinstalled tools with no repo change; `scripts/__tests__/pulumi-cli-pin.test.mjs`).

## Dependencies

→ `gotchas-dependencies.md` (`package.json` / `pnpm-lock.yaml` / Dockerfiles).

## Releases (changesets / rialto)

→ `gotchas-releases.md` (`.changeset/**` and rialto package files).

## Claude Code Remote / cloud sessions

- **CCR sessions have `gh`, but GraphQL-backed subcommands are blocked; `gh api` REST works** (#5958). `gh auth status` reporting an invalid token is misleading.

  | Symptom                                                               | Meaning                                                                                  |
  | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
  | `HTTP 403: GitHub GraphQL is not available from Claude Code sessions` | Any `gh issue`/`pr`/`label`/`search`/`repo` metadata call, not a named few; use `gh api` |
  | `HTTP 403: Resource not accessible by integration`                    | No `actions: write`: cannot dispatch workflows by any path                               |
  | `401 Bad credentials` on `gh api`                                     | Different class: token scoped for git-over-HTTPS only (#3689/#3937)                      |

  `mbe check-model --issue` and `mbe issue transition` fail here likewise. **`gh api` REST is the only path; `mcp__github__*` is retired bar `subscribe_pr_activity`** (2026-12-01). CCR environments change without a repo diff: re-measure if symptoms differ.

  - **Large MCP results land on disk, not in context**: an over-cap result is written to a file and the tool returns its path; read it with `jq`, don't re-query.
  - **Pin error-shape detectors to a string captured verbatim from a real log** (#6312). `--search "label:a label:b"` ANDs labels (comma form ORs); REST `state_reason` is lowercase.

- **Auto mode's classifier denies PR merges (`[Merge Without Review]`, #6125).** Locally a `.claude/settings.json` allow rule matching one plain merge call passes; cloud routines ignore it (2026-11-07). Still denied: stop merging; routines use `reviewed-merge.yml`.

## Deploy / static sites

- **Static sites deploy as Cloudflare Workers with Service Bindings, never CF Pages**: cached HTML references dead bundle hashes (blank page after every deploy); headers can't fix it.
- **DO reports every non-zero build exit as `BuildJobTerminated` / "resource exhaustion"**: not diagnostic (#5677 was a missing `COPY patches ./patches`). Read `doctl apps logs <app-id> <component> --type=build --deployment <id>` (component positional). Anything the root `package.json` references by path is a build-context dependency of every image (`dockerfile-pnpm-patches.test.mjs`).
- **`Deploy Services` concludes `success` while deploying nothing when the circuit breaker is open**: check `Deploy API Services`' job conclusion. After fixing, reset (`gh workflow run circuit-breaker.yml -f force=true`) and re-dispatch.

## Shell (zsh)

- **Never use `status` as a shell variable name** (read-only in zsh). Use `run_state`, `http_code`, `phase`, `result`.

## Auth0 / E2E

→ `gotchas-auth0-e2e.md`. Cross-cutting, kept here: **`gh secret set NAME` without `--body` silently sets `""`**: always `--body "value"`.

## Fastify / rate limiting

→ `gotchas-fastify.md` (`services/**`, `packages/service-bootstrap/**`).

## Prisma + DO migrate

→ `gotchas-prisma.md` (Prisma schemas, migrations, `infrastructure/migrate/**`).

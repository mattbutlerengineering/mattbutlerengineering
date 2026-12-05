# Known gotchas

Project-specific traps that are **still live**. Read these before diving into pre-commit, release, or deploy work.

> **Format:** one entry = the rule, the reason in a clause, and an issue/PR link. Incident narratives (measurements, run IDs, timelines) go in the PR, `docs/fixes/<slug>/`, or `.claude/reflections/` — not here. This file loads into every session, so its size is budgeted by `scripts/check-instruction-budget.mjs`. Once a trap is pinned by a test, shrink its entry to "pinned by `<test>`" or drop it. The pre-compression narratives are preserved at `git show 0e870c555:.claude/rules/gotchas.md`.
>
> **Domain-specific gotchas** live in path-scoped siblings that load only when a matching file is read: `gotchas-pulumi.md`, `gotchas-dependencies.md`, `gotchas-releases.md`, `gotchas-fastify.md`, `gotchas-prisma.md`, `gotchas-auth0-e2e.md`, `gotchas-worker-shell.md`, `gotchas-hooks.md`, `gotchas-ci-authoring.md`, `gotchas-metrics.md`.
>
> **Adding entries:** after an autonomous loop, run `/idea-to-prod:knowledge-base`'s harvest (`kb.py harvest <main checkout root> --days N` — a worktree path finds no transcripts) to propose bullets here with human review.

## Pre-commit / lint

→ Hook and lint-staged traps moved to `.claude/rules/gotchas-hooks.md` (loads for `.claude/hooks/**`, `.husky/**`, `lint-staged.config.js`).

- Pre-commit runs `eslint --fix` (lint-staged) + `check-adr`. There is no `post-commit` or `post-checkout` hook (#6633).
- JSX strings with `'` fail `react/no-unescaped-entities` — use `&apos;`.
- **Rialto components should not call `setState` inside a `useEffect` body** — render loop. `react-hooks/set-state-in-effect` is only `warn` (advisory: pre-commit and CI pass; `error` breaks `Combobox.tsx` + 3 hospitality sites). Derive during render or set state in handlers.

- **In a worktree-isolated subagent, hooks still run with `CLAUDE_PROJECT_DIR` = CWD = the MAIN checkout.** Bash hooks resolve the real tree via `hook-input.mjs cwd` + `git -C "$cwd" rev-parse --show-toplevel`; PostToolUse path hooks (`regen-dep-graph.sh`, `check-changeset.sh`) resolve the edited file's own tree via `git -C "$(dirname "$file_path")"`. Pinned by the worktree cases in `hook-input.test.mjs`. Never read a worktree hook's silence as "nothing drifted".
- **`run-related-tests.sh` reports a failing sibling test as `additionalContext`; silence = pass _or_ no sibling test** (#8518; pinned by `run-related-tests-hook.test.mjs`).
- **`check-changeset.sh` warns when rialto published source changes without a changeset in the diff** (same rule as CI's `check-rialto-changeset.mjs`). Advisory via `additionalContext` (#8519), fails open — a missing warning is not proof CI passes.

## Pre-push / typecheck

- **Vitest does NOT typecheck; every package's `typecheck` runs `tsc` over its tests via a sibling `tsconfig.test.json`** (`extends ./tsconfig.json`, `noEmit`, explicit `"exclude": []` — `exclude` is inherited through `extends`). Same-basename `foo.test.ts` + `foo.test.tsx`: tsc silently drops the `.tsx`. Pinned by `scripts/__tests__/typecheck-covers-tests.test.mjs` (#6158). New test location → also widen turbo `tasks.typecheck.inputs` (per-package `inputs` must start with `$TURBO_EXTENDS$`; `turbo-task-inputs.test.mjs`) or a cached green replays. App `lint` covers `e2e/**` (`app-lint-covers-e2e.test.mjs`). Still uncovered: JS tests.
- **`.husky/pre-push` no longer runs the antipattern ratchet or destructive-migration check** (#9069 moved both to pre-commit + CI only) — it only runs `guard-direct-push-to-main.mjs`, conditional CLI build + `pnpm regen`, and `pnpm regen --check`. Push-time typecheck isn't fully blind either: Claude Code's own `.claude/hooks/pre-push-typecheck.sh` (wired via `.claude/settings.json`) typechecks changed packages before any `git push` Claude runs (bypass: `SKIP_PUSH_TYPECHECK=1` or `--no-verify`). A push outside Claude Code still isn't typechecked locally — run `pnpm typecheck` yourself; `CI Gate` is the gate either way.
- **Worktree agents must run `pnpm typecheck` before declaring done** (after `pnpm bootstrap:worktree`, or workspace imports fail TS2307). #2 recurring CI failure.

## Build / pnpm / turbo

- Run `pnpm` from inside a package directory, not the monorepo root — turbo filter errors at the root for `test`/`typecheck`/`build`.
- Parallel `Bash` calls don't share `cd` state — use absolute paths or `pnpm --dir <abs-path>`.
- **Worktree agents must run `pnpm bootstrap:worktree` first** (frozen install + missing workspace `dist/`; no-op when bootstrapped). `isolation: "worktree"` has no `node_modules`; #1 recurring CI failure. `implement-queue-worker` does it as step 0.
- **Cloud sessions self-bootstrap**: a `SessionStart` hook (`scripts/cloud-session-bootstrap.mjs`) installs and builds `@mbe/cli...` when `CLAUDE_CODE_REMOTE=true` and `node_modules` is missing (#8169).
- **`update-branch` can drift generated artifacts** (no regen runs). Fix: `pnpm build --filter @mbe/cli... && pnpm regen`, commit, push.
- **A _stale_ `agent-core/dist` silently narrows implement-queue's review gate** (#3989: `reviewersForDiff` returned `[]` from old dist). `scripts/fast-path-decision.mjs check --pr <N>` folds in the freshness check and fails closed (no fast path, every specialist).
- **No Playwright spec may be silently skipped by CI** (#3955). `rialto-web-e2e.yml` computes its functional list (all `e2e/*.spec.ts` but visual + csp; fails if empty) instead of naming specs (#8723); pinned by `apps/rialto-web/e2e/workflow-coverage.test.ts`. A workflow naming specs must list all.
- **`pnpm exec mbe` fails (`Command "mbe" not found`)** — the bin is never linked. Use `node tools/cli/dist/index.js <cmd>` or `pnpm --filter @mbe/cli start <cmd>`.
- **An exported `new Command(...)` nobody `.addCommand()`s is unreachable, and its unit tests still pass.** Guarded by `scripts/check-orphaned-cli-commands.mjs` in `repo-audit`.
- **Worktree-isolated subagents' Bash is gated by an isolation classifier** that rejects heredocs, compound commands, and ambiguous `git`/`gh`/`sed` forms (27 rejections in one worker). Prescribe up front: Write/Edit for file content (scripts go in the scratchpad, run as one plain `python3 <path>`); one simple command per Bash call with absolute paths; `gh` with explicit `--repo`. Only fires under `isolation: "worktree"`.
- **Committed worker worktrees are never auto-removed** — `scripts/reap-worktrees.mjs` (implement-queue Phase 4) reaps them, refusing any with an open PR or live process; it uses `--force` deliberately (#3950).
- **Turbo's local cache must stay per-checkout** — keep `"cacheDir": ".turbo/cache"` in `turbo.json`, or worktrees replay each other's build output (#3786, #3593).

## CI

→ CI-workflow and gate-authoring traps moved to `.claude/rules/gotchas-ci-authoring.md` (loads for `.github/**`, `scripts/**`, `turbo.json`, `plugins/acmm/**`).

- **GH Actions is paid; batch PRs, one commit per fix** (#10188) — batch on a `--draft`, mark ready once, only after its `ci.yml` run exists (`gh run list --branch <b> --event pull_request`); a same-second ready call leaves `CI Gate` BLOCKED, fix via `update-branch` (#10282); one-push PRs open ready; never push to queued CI. `gh run list --limit 5` before claiming CI is broken.
- **Green-main policy:** no admin-merge through red. Main broken = top priority; emergency revert is the only exception.
- **`CI Gate` is the only required check on `main`; `main` is NOT `strict`** (measured 2026-11-28). `codecov/patch` and `Hospitality E2E` are advisory. A `BEHIND` PR is mergeable. Branch protection is repo state, not code — re-measure (`gh api repos/.../branches/main/protection/required_status_checks`) before building on it; `scripts/main-strictness.mjs` treats any error as strict (ADR-027).
- **No merge queue on this personal-account repo** (ruleset returns `422 Invalid rule 'merge_queue'` even with valid params). Use `gh pr merge <N> --auto --squash --delete-branch`; it does not auto-rebase. Run the review gate **before** `--auto` — once enqueued, GitHub merges on green with no further gate. Dequeue: `--disable-auto`.
- **Package changes regenerate the dependency graph** — `regen-dep-graph.sh` handles Claude Code edits; otherwise `pnpm graph && pnpm generate:dep-graph` before pushing.
- **A red main run does not prove the newest merge caused it** — match each failing job to the diff before reverting (`RCA-PR-8701.md`).
- **Worktree agent PRs may target the wrong base** — verify base ref is `main`; if not, close and recreate.
- **A stale primary checkout reads clean and plausible** — `git status` is clean against its own old HEAD (once 417 commits behind). To reason about what CI runs, use `git show origin/main:<path>` and warn dispatched reviewers (`.claude/memory/corrections/2026-09-21-stale-local-checkout-misread-source.md`).
- **Cold-cache test timeouts:** `buildApp()` cold start and a `pnpm-lock.yaml` change (cold for `@mbe/scripts`, which reads it as data, + changed packages) push suites past vitest's 5 s default (#3588). Fix: `testTimeout: 15000` in that package's `vitest.config.ts`; `scripts/` tests take theirs from `scripts/vitest.config.mjs` (`scripts-vitest-timeout.test.mjs`).
- **A workflow-level `success` can be a skipped run** (Pulumi Deploy, Deploy Services) — check the job-level conclusion.
- **DO + Pulumi dual-deploy race** — every `doctl apps create-deployment` spawns a cancelled "spec updated" deployment; Pulumi spec drift can hang `pulumi up`.
- **`GITHUB_TOKEN`-authored PRs/pushes never fire `ci.yml` (anti-recursion)** — `CI Gate` never appears, nothing is red, PR stays `BLOCKED` (#3538). Fix: dispatch CI on the branch (`gh workflow run ci.yml --ref <branch>`, needs `permissions: actions: write`; reference `drift-fix.yml`). Dispatch-produced check runs are invisible to `statusCheckRollup` (#4023), so `CI Gate` also publishes a **commit status** (#4025, `scripts/ci-gate-commit-status.mjs`). When verifying, read statuses on the SHA the run executed (`gh run view <id> --json headSha`), not the PR's current head. The four `auto-merge` producers route enabling through `merge-queue-eligibility.mjs` and wait on the tier label (#3966, #3972, #4070); `automation-pr-rescue.yml` re-checks stale ones. `AUTOMATION_PAT` serves `reviewed-merge.yml` (`docs/SECRETS.md`). `auto-qa-tune.yml` deliberately opts out.
- **A PR with zero CI runs (`gate-missing`) is distinct from both the token trap and green** (#3969). `classifyCiGateStatus()` in `scripts/ci-gate-status.mjs` separates `green`/`failed`/`pending`/`gate-missing`/`gate-unattributed`; on `gate-missing`, dispatch and re-poll. Never read `fail=0 pend=0` as green without asserting `CI Gate` = `SUCCESS`.
- **A squash-merge's subject comes from the PR title, and a title edited minutes before merge may not be picked up.** Always `gh pr merge <N> --squash --subject "<subject> (#<N>)" --delete-branch`. Retitle when review changes a PR's mechanism. `gh pr edit` is broken here — use `gh api -X PATCH repos/.../pulls/<N> -f title=…`.
- **GitHub's closing-keyword parser ignores negation, and squash keeps commit bodies** — "does not close #N" closes #N (#5668 nearly closed a security tracker with 6 of 7 blockers open). Before merging a PR that must not close its issue, require `gh pr view <N> --json closingIssuesReferences --jq .closingIssuesReferences` to be `[]`.
- **pnpm-lock.yaml quote-style diffs are noise** — `git checkout -- pnpm-lock.yaml`.
- **Uncommitted `packages/rialto-catalog/src/generated-schemas.ts` edits fail the drift-check** — `git checkout --` it before push.
- **Visual baselines are Linux-runner-specific — never commit macOS screenshots.** Preferred: `gh workflow run visual-baseline-regen.yml -f app=<app> [-f grep=<route>]` (opens a `needs-review` PNG PR; merge by hand). Manual source: the `visual-actuals-replica-a` artifact from `visual-noise-floor.yml` (all snapshots + `provenance.json`).
- **Cloud routines cannot regenerate baselines** (no `actions: write`) — label stale-baseline issues `ready-for-human` with the exact dispatch line, never `ready`. Identical pixel delta across unrelated routes = shared chrome moved.
- **A shared Heading/CSS primitive's `line-height` change flips ±1px baselines elsewhere** — expect 18+ failures; regenerate after landing; merging with visual red cascades onto later PRs.
- **Docs-only PRs skip the Build chain and the Test job** — `docs-format` (`ci.yml`, #5787, #8396) runs `pnpm check:prettier`, `check-cursorrules-drift` and `check-instruction-budget` for them; any other guard on markdown must be added there. `gh run rerun --failed` reuses the old merge SHA; use `PUT .../pulls/<N>/update-branch` for a fresh merge ref. `.claude/**/*.md` is covered by `check:prettier`.

## Metrics / staleness detection

→ Moved to `.claude/rules/gotchas-metrics.md` (loads for `scripts/**` and workflows).

- **A bot that writes to an issue/PR invalidates `updatedAt` as a measure of it.** The detector persists its own before-the-write timestamp; consumers read that, never `updatedAt`; unmeasured = age unknown, no fallback (#4274). Also fix the producer's own candidate gate, not just consumers (#5816).

## Pulumi / R2 state backend

→ Moved to `.claude/rules/gotchas-pulumi.md` (loads for `infrastructure/pulumi/**` and Pulumi workflows). Cross-cutting rule kept here: **pin every tool a deploy workflow uses to an exact version, and back the pin with a test** — runner images bump preinstalled tools with no repo change (`scripts/__tests__/pulumi-cli-pin.test.mjs`).

## Dependencies

→ Moved to `.claude/rules/gotchas-dependencies.md` (loads for `package.json` / `pnpm-lock.yaml` / Dockerfiles).

## Releases (changesets / rialto)

→ Moved to `.claude/rules/gotchas-releases.md` (loads for `.changeset/**` and rialto package files).

## Claude Code Remote / cloud sessions

- **`gh` exists in CCR sessions, but GraphQL-backed subcommands are blocked; `gh api` REST works** (corrected 2026-10-02, #5958). `gh auth status` reporting an invalid token is misleading.

  | Symptom                                                               | Meaning                                                                                  |
  | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
  | `HTTP 403: GitHub GraphQL is not available from Claude Code sessions` | Any `gh issue`/`pr`/`label`/`search`/`repo` metadata call, not a named few; use `gh api` |
  | `HTTP 403: Resource not accessible by integration`                    | No `actions: write` — cannot dispatch workflows by any path                              |
  | `401 Bad credentials` on `gh api`                                     | Different class: token scoped for git-over-HTTPS only (#3689/#3937)                      |

  `mbe check-model --issue` and `mbe issue transition` fail here for the same reason. **`gh api` REST is the only path; `mcp__github__*` is retired bar `subscribe_pr_activity`** (2026-12-01). CCR environments change without a repo diff — re-measure if symptoms don't match.

  - **Large MCP results land on disk, not in context.** An over-cap tool result is written to a file and the tool returns its path — read it with `jq` rather than re-running the query.
  - **Pin error-shape detectors to a string captured verbatim from a real log, never a plausible one** (#6312: the GraphQL fallback shipped dead). Also: `--search "label:a label:b"` ANDs labels (comma form ORs); REST `state_reason` is lowercase.

- **Auto mode's classifier denies PR merges (`[Merge Without Review]`, #6125).** Locally a `.claude/settings.json` allow rule matching one plain merge call passes; cloud routines ignore it (2026-11-07). Still denied: stop merging; routines use `reviewed-merge.yml`.

## Deploy / static sites

- **Static sites deploy as Cloudflare Workers with Service Bindings, never CF Pages** — cached HTML references dead bundle hashes, leaving a blank page after every deploy. Architectural, not fixable with headers.
- **DO reports every non-zero build exit as `BuildJobTerminated` / "resource exhaustion"** — not diagnostic (#5677 was a missing `COPY patches ./patches`). Read `doctl apps logs <app-id> <component> --type=build --deployment <id>` (component positional). Anything the root `package.json` references by path is a build-context dependency of every image (`dockerfile-pnpm-patches.test.mjs`).
- **`Deploy Services` concludes `success` while deploying nothing when the circuit breaker is open** — check `Deploy API Services`' job conclusion. After fixing, reset the breaker (`gh workflow run circuit-breaker.yml -f force=true`) and re-dispatch.

## Shell (zsh)

- **Never use `status` as a shell variable name** — read-only in zsh. Use `run_state`, `http_code`, `phase`, `result`.

## Auth0 / E2E

→ Moved to `.claude/rules/gotchas-auth0-e2e.md`. Cross-cutting rule kept here: **`gh secret set NAME` without `--body` silently sets `""`** — always `--body "value"`.

## Fastify / rate limiting

→ Moved to `.claude/rules/gotchas-fastify.md` (loads for `services/**` and `packages/service-bootstrap/**`).

## Prisma + DO migrate

→ Moved to `.claude/rules/gotchas-prisma.md` (loads for Prisma schemas, migrations, and `infrastructure/migrate/**`).

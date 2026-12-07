---
paths:
  - ".github/**"
  - ".claude/implement-queue.md"
  - ".claude/skills/**"
  - ".claude/agents/**"
  - "docs/routines/**"
  - "scripts/**"
  - "pnpm-lock.yaml"
  - "packages/rialto-catalog/src/generated-schemas.ts"
  - "apps/*/e2e/**"
  - "**/vitest.config.*"
---

# Known gotchas: CI runs, PR merging and baselines

> Moved verbatim from `gotchas.md` to load only when matching files are read. Same entry format. The cross-cutting CI rules (paid Actions, green-main, `CI Gate`, squash subject, wrong base, stale checkout) stay in `gotchas.md`.

- **`CI Gate` is the only required check on `main`; `main` is NOT `strict`** (measured 2026-11-28). `codecov/patch` is advisory. `Hospitality E2E` stays advisory until the Owner adds it to branch protection (#11259, decided in #9834); PRs get that status (branches cut before #11258 need an update first): `e2e-after-ci.yml` after `pull_request` CI, ci.yml's `e2e-dispatch` after dispatched CI (no `workflow_run` fires for those), an exempt success for fork and Dependabot PRs (never over an existing status). A `BEHIND` PR is mergeable. Branch protection is repo state: re-measure (`gh api repos/.../branches/main/protection/required_status_checks`) before building on it; `scripts/main-strictness.mjs` treats any error as strict (ADR-027).
- **No merge queue on this personal-account repo** (ruleset returns `422 Invalid rule 'merge_queue'`). Use `gh pr merge <N> --auto --squash --delete-branch`; no auto-rebase. Run the review gate **before** `--auto`: GitHub then merges on green with no further gate. Dequeue: `--disable-auto`.
- **Package changes regenerate the dependency graph**: `regen-dep-graph.sh` covers Claude Code edits; otherwise `pnpm graph && pnpm generate:dep-graph` before pushing.
- **A red main run does not prove the newest merge caused it**: match each failing job to the diff before reverting (`RCA-PR-8701.md`).
- **Cold-cache test timeouts:** `buildApp()` cold start, or a `pnpm-lock.yaml` change (cold for `@mbe/scripts`, which reads it as data, + changed packages), exceeds vitest's 5 s default (#3588). Fix: `testTimeout: 15000` in that package's `vitest.config.ts`; `scripts/` tests use `scripts/vitest.config.mjs` (`scripts-vitest-timeout.test.mjs`).
- **`GITHUB_TOKEN`-authored PRs/pushes never fire `ci.yml` (anti-recursion)**: no `CI Gate`, nothing red, PR stays `BLOCKED` (#3538). Fix: `gh workflow run ci.yml --ref <branch>` (needs `permissions: actions: write`; reference `drift-fix.yml`). Dispatched check runs are invisible to `statusCheckRollup` (#4023), so `CI Gate` also publishes a **commit status** (#4025, `scripts/ci-gate-commit-status.mjs`). Verify statuses on the SHA the run executed (`gh run view <id> --json headSha`), not the PR's current head. The four `auto-merge` producers enable via `merge-queue-eligibility.mjs` and wait on the tier label (#3966, #3972, #4070); `automation-pr-rescue.yml` re-checks stale ones. `AUTOMATION_PAT` serves `reviewed-merge.yml` (`docs/SECRETS.md`). `auto-qa-tune.yml` deliberately opts out.
- **A `failure` run with ZERO jobs is not a test failure — exclude zero-job runs before reading any failure rate, and never use `actions/runs` `total_count` as the denominator (it caps at 2500, returning 2500 for one day and for a whole year alike; sum sub-2500 sub-ranges instead).** Almost every push to `changeset-release/main` spawns ~8 bot-origin `pull_request` runs (`CI`, `CodeQL`, `Secret Scan`, `ai-attribution`, `Auto Review`, `PR Preview Deploy`, `Deploy Storybook`, `Rialto Visual Regression`) that conclude `failure` with `jobs.total_count == 0`, so there are no logs to read: **72 of the 73 such failures in the 7 days to 2026-12-07**, which was 17% of that window's 430 `failure`-conclusion runs (but only ~2.6% of its ~16,575 runs). The 73rd (run 47277845694, `CI`, 12-04) has 12 jobs and is a real failure, so never assume the whole branch is noise. A further **32 runs** on that branch sat at `action_required`. Costs no runner minutes, only signal fidelity. Cause is a repo setting, not a workflow file (#10950 tracks the sibling case: `pull_request_target` at 1,315 of 1,315 `startup_failure` for 12-03..12-07).
- **A PR with zero CI runs (`gate-missing`) is neither the token trap nor green** (#3969). `classifyCiGateStatus()` in `scripts/ci-gate-status.mjs` separates `green`/`failed`/`pending`/`gate-missing`/`gate-unattributed`; on `gate-missing`, dispatch and re-poll. Never read `fail=0 pend=0` as green without `CI Gate` = `SUCCESS`.
- **GitHub's closing-keyword parser ignores negation, and squash keeps commit bodies**: "does not close #N" closes #N (#5668). Before merging a PR that must not close its issue, require `gh pr view <N> --json closingIssuesReferences --jq .closingIssuesReferences` to be `[]`.
- **pnpm-lock.yaml quote-style diffs are noise**: `git checkout -- pnpm-lock.yaml`.
- **Uncommitted `packages/rialto-catalog/src/generated-schemas.ts` edits fail drift-check**: `git checkout --` it before push.
- **Visual baselines are Linux-runner-specific: never commit macOS screenshots.** Preferred: `gh workflow run visual-baseline-regen.yml -f app=<app> [-f grep=<route>]` (opens a `needs-review` PNG PR; merge by hand). Manual source: `visual-actuals-replica-a` artifact from `visual-noise-floor.yml` (all snapshots + `provenance.json`).
- **Cloud routines cannot regenerate baselines** (no `actions: write`): label stale-baseline issues `ready-for-human` with the exact dispatch line, never `ready`. Identical pixel delta across unrelated routes = shared chrome moved.
- **Docs-only PRs skip the Build chain and Test job**: `docs-format` (`ci.yml`, #5787, #8396) runs `pnpm check:prettier`, `check-cursorrules-drift` and `check-instruction-budget`; add any other markdown guard there. `gh run rerun --failed` reuses the old merge SHA; use `PUT .../pulls/<N>/update-branch` for a fresh merge ref. `check:prettier` covers `.claude/**/*.md`.
- **`update-branch` can drift generated artifacts** (no regen). Fix: `pnpm build --filter @mbe/cli... && pnpm regen`, commit, push.
- **A _stale_ `agent-core/dist` silently narrows implement-queue's review gate** (#3989: `reviewersForDiff` returned `[]`). `scripts/fast-path-decision.mjs check --pr <N>` checks freshness and fails closed (no fast path, every specialist).

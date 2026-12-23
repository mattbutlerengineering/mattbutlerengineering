---
id: ADR-074
title: Required CI and E2E Are Staged and Test the Merged Tree
status: active
date: 2026-12-22
---

# ADR-074: Required CI and E2E Are Staged and Test the Merged Tree

Builds on [ADR-016](ADR-016-green-main-merge-gating.md) and [ADR-036](ADR-036-pr-ci-finishes-in-under-15-minutes.md). Tracked by #13171 (#13166, #13167).

## Context

A live audit on 2026-12-22 measured severe regressions in merge latency and cross-PR reliability:

- **PR lead time (last 30 merged PRs):** p50 32.1 min, p90 59.7 min, max 71.0 min.
- **PR `CI` wall time (last 50 runs):** p50 15.5 min, p90 31.2 min, max 35.9 min — **54% breach [ADR-036](ADR-036-pr-ci-finishes-in-under-15-minutes.md)'s 15 min p90 cap** (regressed from 10.3 min on 2026-12-06).
- **Queue starvation under the 20-runner cap:** 70–80% of PR CI wall time was spent queued. `e2e-after-ci.yml` had been switched to trigger on `CI` `types: [requested]`, launching multi-shard E2E runs in parallel with CI and competing directly with `CI Gate` for runners.
- **Split-brain test trees:** `ci.yml` runs on `pull_request` (`refs/pull/N/merge`, i.e., PR + latest `main`), while `e2e.yml` runs via `workflow_dispatch --ref <head_branch>` (PR head alone, without `main`). Once `main` advanced, `CI Gate` and `Hospitality E2E` validated different code trees.
- **Global `pnpm audit` red walls:** Both `main` CI failures in the last 100 pushes were `Run pnpm audit (network-resilient)` inside `Build`. Any new upstream advisory turned every unrelated PR red until an override landed.
- **Hardcoded RLS integration suite list:** `ci.yml` listed 28 `DATABASE_URL`-gated reservations integration test files inline, making `.github/workflows/ci.yml` the #1 merge-conflict hotspot across the last 40 merged PRs.
- **Bot PR deadlock on required `actionlint`:** `actionlint` is a required check on `main`, yet `workflow-lint.yml` only listened to `pull_request`. `GITHUB_TOKEN`-authored PRs (such as `#13055`, `chore: version packages`, stuck `BLOCKED` for 22+ hours) never trigger `pull_request` workflows and could never obtain an `actionlint` check.

## Decision

Five concrete invariants are enforced immediately:

1. **E2E dispatches only after `CI` completes successfully.** `e2e-after-ci.yml` triggers on `workflow_run` `types: [completed]` with `conclusion == 'success'` on both `dispatch` and `exempt`. Advisory/downstream E2E shards never compete with `CI Gate` for runner slots under the 20-concurrent-job cap.
2. **E2E ephemerally merges `origin/main` into the PR head before running suites.** `scripts/merge-origin-main.mjs` runs in `e2e.yml` (`hospitality-e2e`, `marketing-e2e`, `gen-e2e`) whenever `inputs.head_sha != ''`, before `pnpm install`. If `origin/main` conflicts with the PR branch, the merge aborts cleanly and fails fast with a `::error::` annotation naming the conflicting files. Commit statuses continue to attach to `inputs.head_sha`.
3. **`Run pnpm audit (network-resilient)` is scoped to dependency inputs on pull requests.** `prepare` emits `has_dep_changes` by diffing `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `:(glob)**/package.json`, `patches/`, and `.npmrc` with `--no-renames` on `pull_request`. Non-PR events (`push` to `main`, `merge_group`, `workflow_dispatch`) always run the audit unconditionally; `schedule` (the container-only weekly rescan) skips it.
4. **Reservations RLS integration suites are auto-discovered.** `scripts/discover-rls-integration-suites.mjs` recursively finds every `*.test.ts` file under `services/reservations/src` matching `/describe\.skipIf\(\s*!\s*DATABASE_URL\s*\)/`, failing closed if zero suites are found. `ci.yml` invokes the script instead of maintaining a hardcoded list.
5. **`workflow-lint.yml` supports `workflow_dispatch` for automation PRs.** `workflow-lint.yml` adds `workflow_dispatch:` (with per-branch concurrency for dispatched runs), and `ci.yml`'s `e2e-dispatch` job dispatches `workflow-lint.yml` on the branch when an open PR is found on a `workflow_dispatch` CI run.

## Consequences

- **Benefits:**
  - `CI Gate` stops losing runner slots to parallel multi-shard E2E runs, restoring the ordering [ADR-036](ADR-036-pr-ci-finishes-in-under-15-minutes.md) requires.
  - `CI` and `E2E` validate the same combined tree (`PR + origin/main`), catching cross-PR integration breaks and conflicts before merge.
  - Unrelated code PRs are no longer blocked by newly published npm advisories; lockfile/manifest PRs and every `main` push remain audited.
  - Adding a new `DATABASE_URL`-gated reservations integration test no longer requires editing `.github/workflows/ci.yml`, eliminating a frequent merge-conflict hotspot.
  - `GITHUB_TOKEN`-authored PRs (such as `changeset-release/main`) receive `actionlint` and stop deadlocking on branch protection.
- **Trade-offs:**
  - For PRs that touch app/service code, `Hospitality E2E` wall time starts after `CI` finishes instead of overlapping it. Under the 20-runner cap, overlapping degraded both `CI` and `E2E`; serializing protects the required gate first.
  - A merge conflict between a PR branch and `origin/main` now fails `E2E` fast instead of testing a stale standalone head.
  - A newly published high-severity advisory between dependency PRs surfaces on the next `push` to `main` (60+ times/day) or dependency PR rather than immediately stalling unrelated feature PRs.
  - Dispatched `workflow-lint.yml` runs on automation PRs still require a check run/status — long term, folding `actionlint` into `CI Gate` (#13168) removes the duplicate runner altogether.

## Alternatives Considered

### Keep `e2e-after-ci.yml` on `types: [requested]`

Rejected. It assumed ~0.1 min queue wait, which does not hold at 60+ merges/day under a 20-runner cap. Live measurements showed 31.2 min p90 `CI` wall time and 64 concurrent in-progress runs.

### Enable GitHub Merge Queue directly

Deferred to [ADR-075](ADR-075-batched-merge-serialization-over-nonstrict-burst-merges.md) and #13168 because `mattbutlerengineering` is a `User`-owned repository (`owner.type == "User"`), where native GitHub Merge Queue is unavailable without transferring to an Organization.

### Run `pnpm audit` unconditionally on every PR

Rejected. It caused both `main` push failures in the last 100 runs and turns unrelated PRs red whenever an upstream advisory lands.

### Maintain the hardcoded RLS suite list in `ci.yml`

Rejected. Every new integration test edited the same lines of `.github/workflows/ci.yml`, creating avoidable merge conflicts across concurrent PRs.

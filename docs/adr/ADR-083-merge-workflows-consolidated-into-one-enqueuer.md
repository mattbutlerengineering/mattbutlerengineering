---
id: ADR-083
title: Merge Workflows Consolidated into One Enqueuer
status: active
date: "2026-12-25"
---

# ADR-083: Merge Workflows Consolidated into One Enqueuer

Refs #13168, #13628. Builds on [ADR-016](ADR-016-green-main-merge-gating.md) (green `main`, `CI Gate` is the required check) and [ADR-082](ADR-082-every-ci-fix-names-its-root-cause-and-adds-a-guard.md) (merge-guard evidence).

## Context

Four workflows shared the merge path: `merge-queue.yml` (enable auto-merge for `has-pr` PRs), `auto-merge.yml` (enable auto-merge for trusted `auto-merge`-labeled automation PRs), `reviewed-merge.yml` (merge `reviewed` PRs with an owner verdict via `AUTOMATION_PAT`), and `automation-pr-rescue.yml` (rescue stale automation/conductor PRs). They overlapped in triggers, permissions, and merge-guard call sites, which made the merge surface hard to audit and expensive to run.

#13168 evaluated moving to a GitHub Organization and native GitHub Merge Queue. The Owner decision was "don't do this for now": the repo stays user-owned, so native Merge Queue is unavailable.

## Decision

Keep the user-repo auto-merge enqueue model. Do not adopt native GitHub Merge Queue while the repo remains user-owned.

Consolidate the four workflows into a single workflow, `.github/workflows/merge-queue.yml`, with separate jobs for each responsibility:

- **enqueue-auto-merge** — both unreviewed enqueue paths, in one job: it enables/disables GitHub auto-merge for `has-pr` PRs, and enables it for trusted `auto-merge`-labeled automation PRs, each after `merge-guard.mjs` allows it. Each path keeps its former job `if:` on its own step. They were two sibling jobs (`enqueue-has-pr` and `enqueue-auto-merge`) until #11122: identical `permissions:` and token, ~10 s of API reads each, and therefore two billed runner-minutes on every `CI` success.
- **reviewed-merge** — merges `reviewed` PRs that carry an owner verdict, using `AUTOMATION_PAT` so main push workflows fire; falls back to arming auto-merge when required checks are still pending.
- **rescue** — runs `scripts/rescue-automation-prs.mjs` to update stale automation/conductor PRs, re-dispatch CI, and backfill tier labels.

The workflow is a thin enqueuer/controller: it does not weaken `merge-guard.mjs`. Every path that enables or performs a merge still requires `merge-guard.mjs check` to pass for the current head SHA.

## Consequences

The merge surface has one workflow file to audit. Trigger and permission changes happen once.

The job split preserves the distinct trust boundaries: reviewed merges still use `AUTOMATION_PAT`; the enqueuer jobs use `GITHUB_TOKEN`; rescue prefers `AUTOMATION_PAT` and falls back to `GITHUB_TOKEN`. Concurrency remains non-cancelling so a queued merge/rescue run is not dropped.

If the repo later moves to a GitHub Organization and adopts native Merge Queue, this workflow should be replaced by a native-queue configuration and a minimal enqueuer, with a new ADR superseding this one.

## Alternatives Considered

- **Move to a GitHub Organization and adopt native Merge Queue** (#13168): rejected for now by the Owner ("don't do this for now"); unavailable while the repo is user-owned.
- **Leave the four workflows separate:** keeps historical trigger/concurrency tuning but retains overlapping permissions, triggers and merge-guard call sites, which is what made the merge surface hard to audit.
- **One job for all four responsibilities:** smaller file, but would collapse distinct trust boundaries (`AUTOMATION_PAT` for reviewed merges versus `GITHUB_TOKEN` for enqueue/rescue) and require a single trigger/concurrency policy across incompatible arms.

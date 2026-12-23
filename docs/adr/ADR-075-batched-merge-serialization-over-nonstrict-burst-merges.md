---
id: ADR-075
title: Batched Merge Serialization Over Non-Strict Burst Merges
status: proposed
date: 2026-12-22
---

# ADR-075: Batched Merge Serialization Over Non-Strict Burst Merges

Builds on [ADR-016](ADR-016-green-main-merge-gating.md), [ADR-023](ADR-023-merge-train-batch-composition.md), [ADR-027](ADR-027-same-zone-batching-under-nonstrict-main.md), [ADR-036](ADR-036-pr-ci-finishes-in-under-15-minutes.md), and [ADR-074](ADR-074-required-ci-and-e2e-are-staged-and-test-the-merged-tree.md). Tracked by #13171 (#13168, #13169).

## Context

Even after [ADR-074](ADR-074-required-ci-and-e2e-are-staged-and-test-the-merged-tree.md) stops E2E from starving `CI Gate`, the underlying merge topology still creates burst saturation and cross-PR breakage:

- **Account limitation:** `mattbutlerengineering` is owned by a personal `User` account (`owner.type == "User"`), which prevents enabling native GitHub Merge Queue.
- **Burst merges flood `main`:** With `strict: false` on `main` and 60+ merges/day, bursts of 5–7 merges inside 4–9 minutes each trigger a non-cancellable `CI-<sha>` run plus `Deploy Services`, `Deploy Static`, `Post-Merge Reconciliation`, `Pulumi Deploy`, `Revert Watchdog`, and `Post-Deploy Check` — dumping 35–60 non-cancellable jobs ahead of open PRs (`main` CI runs reached 57.3 min).
- **Redundant merge/rescue automation:** Four overlapping custom workflows (`merge-queue.yml`, `auto-merge.yml`, `reviewed-merge.yml`, `automation-pr-rescue.yml`) accounted for 51 of the last 100 workflow runs, mostly `skipped` or `cancelled`.
- **Advisory workflow contention and drift:** `preview-deploy.yml`, `apps-visual.yml`, `codeql.yml`, and `storybook.yml` compete with `CI` on every push. `apps-visual.yml` compares PRs against asynchronously refreshed `main` HEAD baselines (queued 20–40 min behind), leaving 5 of 10 open PRs red on `Visual Regression (hospitality)`.
- **Post-merge commits on `main`:** `post-merge.yml` pushes `chore: regenerate generated files [skip ci]` directly to `main`, introducing silent drift conflicts for in-flight PRs.

## Decision

_Proposed — pending Owner decision on #13168:_

1. **Transfer the repository to a GitHub Organization** so native GitHub Merge Queue becomes available, and evaluate upgrading Actions concurrency (40–60 concurrent jobs or autoscaled self-hosted runners) to match 60+ merges/day.
2. **Enable a batched `main` Merge Queue ruleset:**
   - Squash merge only.
   - `grouping_strategy: ALLGREEN`, `max_entries_to_build: 4`, `min_entries_to_merge: 1`, `min_entries_to_merge_wait_minutes: 2`.
   - Required checks: `CI Gate` + `Hospitality E2E` (with `actionlint` folded into `CI Gate` and removed as a standalone required check).
3. **Move `e2e.yml` to `merge_group` and eliminate redundant `push: [main]` full tests:**
   - Every batch entering `main` executes `CI Gate` and `Hospitality E2E` together against the exact combined tree (`github.sha`).
   - Failed batches auto-bisect in GitHub Merge Queue and eject only the offending PR.
   - `push: [main]` runs deploys and visual baseline refresh once per batch instead of repeating full unit/build suites per PR.
4. **Collapse the four custom merge/rescue workflows into a single thin enqueuer** that evaluates `scripts/merge-guard.mjs` and calls `gh pr merge --auto --squash` into the native Merge Queue.
5. **Defer heavy advisory PR workflows and pin visual baselines (#13169):**
   - Defer `preview-deploy.yml`, `apps-visual.yml`, and `storybook.yml` so they do not starve `CI Gate` on WIP pushes.
   - Compare `apps-visual.yml` against PR merge-base baselines instead of drifting `main` HEAD.
   - Enforce `pnpm regen` in PR / `merge_group` checks and stop `post-merge.yml` from pushing `[skip ci]` commits directly to `main`.

## Consequences

- **Benefits:**
  - Eliminates untested `A + B` combinations landing on `main` and prevents a single bad interaction from poisoning sibling PRs.
  - Cuts runner demand by batching 3–5 PRs into one `merge_group` E2E run and one post-merge deploy.
  - Removes 4 overlapping polling/rescue workflows that currently generate half of all workflow runs.
  - Ends visual baseline drift caused by queued `main` baseline captures.
- **Trade-offs:**
  - Transferring to a GitHub Organization is an Owner-executed administrative change with URL/redirect, secret, GitHub App, and billing considerations (some third-party integrations and tokens must be verified post-transfer).
  - Merge queue adds a 2–10 min batching wait before landing on `main` (far shorter than the current 32–60 min queue + retry loop).
  - Removing `push: [main]` full CI runs requires strict enforcement that no PR bypasses the Merge Queue ruleset (except documented emergency reverts).

## Alternatives Considered

### Keep non-strict `main` with custom merge workflows (status quo)

Rejected. At 60+ merges/day, non-strict burst merges saturate the 20-runner cap and leave PRs validating stale bases against a moving `main`.

### Enable `strict: true` without Merge Queue

Rejected (consistent with [ADR-016](ADR-016-green-main-merge-gating.md) and [ADR-023](ADR-023-merge-train-batch-composition.md)). Without batching, `strict: true` creates an O(k²) `update-branch` and full-CI rerun storm across concurrent PRs.

### Build a custom batched merge train in GitHub Actions

Rejected. Reimplementing speculative batching, bisect, ejection, and race-free queue state in YAML/scripts duplicates what native GitHub Merge Queue provides with higher maintenance cost and failure modes.

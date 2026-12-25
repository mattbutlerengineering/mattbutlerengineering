---
id: ADR-082
title: Every CI Fix Names Its Root Cause and Adds a Guard
status: active
date: "2026-12-24"
---

# ADR-082: Every CI Fix Names Its Root Cause and Adds a Guard

Refs #13797. Builds on [ADR-016](ADR-016-green-main-merge-gating.md) (green `main`) and [ADR-018](ADR-018-learning-loop-architecture.md) (learning loop).

## Context

A CI failure that is patched but not understood comes back. `check-kb` broke `main` (#13656) and was fixed in #13660. Within a day the same "is stale" error failed `main` and unrelated PRs again: #13752, #13766 and #13749 each carried the same `verified:` edit to one KB page that #13747 had already merged. Squash-merging made their page edits empty, so only their source changes landed.

`docs/routines/fix-protocol.md` already asks routines for a root cause, but it binds only the `mbe-*` routines and nothing checks it. `scripts/revert-rca.mjs` covers reverted PRs only and is run by hand.

## Decision

A fix for a CI failure names the root cause and adds a guard that stops a repeat, in the same PR.

1. **Scope.** A failure on `main`, on a scheduled run, or on PRs that did not cause it. A PR that turns red from its own change just gets fixed: the check did its job.
2. **Cause, not symptom.** Use the what, where and why test in `docs/routines/fix-protocol.md` section 1.
3. **Guard.** A test, lint rule, `check-*.mjs`, hook or workflow change that would have caught the failure. It must fail without the fix.
4. **Not guards.** A rerun, a retry, a longer timeout, a raised budget, a skipped test or prose. They may unblock work, but the `ci-fix` issue stays open.
5. **Reverts** are exempt so `main` recovers fast. The issue stays open until the cause is fixed.
6. **External causes** may have no guard, with the reason stated.

A PR is a CI fix when it has the `ci-fix` label, closes an issue with that label, or its title starts with `fix(ci)` or `ci-fix`. Such a PR carries two lines in its body:

```
ci-root-cause: <one sentence>
ci-guard: <repo path changed in this PR>
```

or `ci-guard: none - external: <reason>` (also `judgment`).

This prevents repeats of a known cause. It cannot promise that CI never fails.

## Enforcement

`scripts/lib/ci-root-cause-evidence.mjs` decides. `.github/workflows/ci-root-cause.yml` reports on the PR, and `scripts/merge-guard.mjs` refuses the merge. The workflow is not a required check, so a raw `gh pr merge` skips the rule.

The check proves that a guard was named and changed. Review judges whether it is a good guard. An issue closed by hand, with no PR, is not caught.

## Consequences

CI fixes take longer: each needs a diagnosis and usually a test. In return each failure makes the pipeline stricter. A guard can itself be flaky or noisy, and that is a CI failure covered by this rule.

The first application is the `check-kb` repeat above: `docs/kb/**` joins the merge guard's shared-invariant paths, so a PR touching a KB page is brought up to date with `main` and re-run before it merges.

## Alternatives Considered

- **Prose only** in agent instructions: easy to skip, and `docs/gotchas-lifecycle.md` already asks for a check before prose.
- **Make `main` strict:** catches merge collisions only, and costs a rebase and CI round per merge (ADR-016).
- **File a root-cause issue after each failure:** splits the fix from the guard, and the second half can sit in the backlog.

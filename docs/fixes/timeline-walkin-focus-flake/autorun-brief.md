# Autorun brief — timeline-walkin-focus-flake

stop-after: decompose

## What and why

Maintenance run (defect) for issue #11360. `apps/hospitality/src/pages/TimelinePage.test.tsx`
failed once on `expect(document.activeElement).toBe(walkIn)` in
`Test (Node 22, hospitality)` on PR #11352 (head c3289dd64, run
47962095076). 8774 of 8775 tests passed, and #11352's diff touches only
`claude-md-sync` files — the failure is a flake in the test, not a
regression from that PR.

Done criterion from the issue: the assertion no longer depends on
animation-frame timing.

## Run scale and slug

Maintenance run, slug `timeline-walkin-focus-flake`, directory
`docs/fixes/timeline-walkin-focus-flake/`. Re-entry depth is capture's
call; the expected call is `re-entry: implement` — a test-only timing fix
in one file, no design decisions.

## Target state

Every `document.activeElement` assertion in `TimelinePage.test.tsx` that
today rides on a fixed count of `requestAnimationFrame` flushes is
deterministic: it either polls (`waitFor`) or drives a controlled rAF
queue, and the Drawer-restore race test still proves
`SETTLE_AFTER_RESTORE` wins the race.

## Scope boundaries

In scope: `apps/hospitality/src/pages/TimelinePage.test.tsx` assertions on
`document.activeElement` and the frame-flushing helpers around them. If
the deterministic rewrite needs a shared test helper, it may live next to
`useFocusAfter.test.tsx`'s existing pattern.

Out of scope: `useFocusAfter.ts` runtime behavior (the hook is not the
defect), `useFocusAfter.test.tsx`'s own suites, and any product code.

## Tracker

Intake issue: #11360 (this run's seed). No other tracker interaction from
this run; the conductor owns issue/PR state. No new issues are filed.

## IDs

Reserved block for this item: ADR 52, WO 82-86. Expected use: none (a
test-only fix at implement depth writes no ADR and no breakdown.md); if
capture finds design depth instead, draw from this block only and stop
when it runs out.

## User-facing surface

No. Test-only change; no PRD/UX stage exists on a maintenance run anyway.

## Release authorization

None. Moot — this run stops after Decompose (blueprint gate); Implement
onward is dispatched separately by the conductor.

## Operate

skip — no retro this run; the run stops at the blueprint gate.

## Constraints

- Work only in this worktree; no push, no gh, no tracker writes.
- Budget ceiling $4.99 for the whole run; pr-body.md at the worktree root
  stays current and uncommitted.
- Docs-only commits; `scripts/conductor-gate.sh` (install + lint +
  typecheck + test) is not run at the blueprint gate.

---
stage: capture
run: maintenance:timeline-walkin-focus-flake
date: 2026-12-07
re-entry: implement
intake: "#11360"
assumptions:
  - "Autorun brief answered the capture interview; no live user input."
  - "Work-already-in-flight and open-PR pre-flight checks COULD NOT RUN: this worktree has no GitHub credential and its tool policy allows no gh and no git branch/worktree listing. Verified instead that no docs/fixes run directory claims this flake; the conductor owns PR-level dedup for batch b20261207."
  - "Capture ran inline in the orchestrator, not as a fresh subagent, to keep the run under its $4.99 ceiling; artifacts remain the only state."
  - "The exact failing test case in run 47962095076 is unverified (CI logs unreachable from here); the candidate ranking below is from reading the test file, labelled a hypothesis."
---

# Defect: TimelinePage walk-in focus assertion flakes on animation-frame timing

## Defect

`apps/hospitality/src/pages/TimelinePage.test.tsx` failed once on
`expect(document.activeElement).toBe(walkIn)` in `Test (Node 22,
hospitality)` on PR #11352 (head c3289dd64, run 47962095076). 8774 of
8775 tests passed; #11352's diff touches only `claude-md-sync` files, so
the test is flaky, not newly broken. Expected: the suite passes every
run, and no focus assertion depends on how many animation frames have
elapsed. Observed: at least one assertion rides on a fixed
`requestAnimationFrame` schedule and loses when CI timing shifts.

## Reproduction / Evidence

- CI: run 47962095076, job `Test (Node 22, hospitality)`, one failure on
  `expect(document.activeElement).toBe(walkIn)` (issue #11360; the log is
  not reachable from this worktree, so the failing case name is unknown).
- Seven assertion sites match `toBe(walkIn)` in the file (verified in
  this worktree at `dcad03089`): lines 2350, 2394, 2440, 2500, 2513 are
  wrapped in `waitFor`; lines 2473 and 2479 are bare.
- The bare pair sits in "keeps focus on the Walk-in button after the
  phone Drawer's own close restore races it" (`TimelinePage.test.tsx:2448-2480`),
  which asserts synchronously, flushes exactly two animation frames via
  `await act(() => new Promise(... requestAnimationFrame ...))`, and
  asserts again — encoding that the Drawer's restore fires in frame one
  and `SETTLE_AFTER_RESTORE`'s re-assertion fires in frame two
  (comment at `:2474-2476`).
- The test file's dialog double also schedules its own
  `requestAnimationFrame` restore (`TimelinePage.test.tsx:360-366`), so
  three rAF producers interleave in that test: the double, the Drawer,
  and `SETTLE_AFTER_RESTORE` (`apps/hospitality/src/hooks/useFocusAfter.ts:36`).
- Not reproduced locally in this run: the worktree has no node_modules
  (docs-only blueprint run). Reproducing the flake deterministically —
  or at least demonstrating the rewritten test red against a reordered
  frame schedule — is the first work item.

## Root-cause hypothesis

Hypothesis, not a finding: the race test (and it alone) asserts focus at
fixed frame offsets. jsdom and React schedule the three competing
`requestAnimationFrame` callbacks in an order the test assumes constant;
under CI load (or a React/jsdom scheduling change) the settle
re-assertion lands one frame later than the test's two flushed frames,
so the bare assertion at `:2473` or `:2479` reads focus mid-race.
Secondary candidate: a `waitFor`-wrapped site times out when a rAF
callback never runs inside its polling window, but `waitFor` retries
make that far less likely to fail exactly once in 8775.

## Blast radius

CI signal only; no guest- or venue-facing behavior. A 1-in-8775 flake in
the hospitality suite red-flags unrelated PRs (it hit a docs-only PR),
burns paid Actions minutes on reruns, and erodes the green-main policy's
trust in a red `Test` job. Present since the race test landed with
#11038's fix; observed once as of 2026-12-07.

## Ruled out

- A regression from PR #11352: its diff touches only `claude-md-sync`
  files, no app or test code (per issue #11360).
- The `useFocusAfter` hook itself misbehaving: `useFocusAfter.test.tsx`
  pins the settle-after-restore behavior with its own `twoFrames()`
  helper and did not fail; the defect is the page test's fixed-frame
  assertion style, not the hook. (Hypothesis-grade — ruled out for this
  run's scope, revisit if the deterministic rewrite still flakes.)

## Work items

- [x] **Deterministic rAF harness for the race test (RED first)** — in
      `TimelinePage.test.tsx`, replace the fixed two-frame flush and bare
      asserts at `:2471-2479` with a controlled scheme: either stub
      `requestAnimationFrame` with an explicit flushable queue (drain
      until empty, then assert once), or make the final assertion
      `await waitFor(() => expect(document.activeElement).toBe(walkIn))`
      after draining all pending frames. First show the current shape is
      order-sensitive (reorder/delay one competing rAF and watch today's
      bare assert fail), then land the rewrite.
  - Accept: the test passes with the competing restore callbacks run in
    any order, and still fails if `SETTLE_AFTER_RESTORE` is removed from
    the page's walk-in close path.
- [x] **Sweep the file for other fixed-frame focus asserts** — audit every
      `document.activeElement` assertion in `TimelinePage.test.tsx`
      (seven `toBe(walkIn)` sites plus the non-walk-in ones, e.g.
      `:1608`) and convert any remaining bare, frame-count-dependent
      assert to the same deterministic scheme; leave `waitFor`-wrapped
      sites alone.
  - Accept: no assertion in the file reads `document.activeElement`
    outside `waitFor` or an explicitly drained rAF queue.
- [x] **Stability evidence** — run the touched describe blocks repeatedly
      (e.g. `pnpm --dir apps/hospitality exec vitest run src/pages/TimelinePage.test.tsx --repeat=25`
      or the repo's equivalent) and record zero failures in
      `verification.md`.
  - Accept: 25 consecutive green repeats quoted in the Verify artifact.

## Notes

Run stops after Decompose (`stop-after: decompose` in autorun-brief.md) —
blueprint gate for conductor batch b20261207; Implement onward is
dispatched separately. With `re-entry: implement`, Architect and
Decompose are skipped and this section is the breakdown. Reserved ids for
this item (ADR 52, WO 82-86) are unused: a test-only fix at implement
depth writes no ADR and no breakdown.md.

**2026-12-07 — Implement, item 1.** Replaced the bare, fixed two-frame
flush at `TimelinePage.test.tsx:2473-2479` with
`await waitFor(() => expect(document.activeElement).toBe(walkIn))`,
matching the other five `toBe(walkIn)` sites in the same file (defect.md's
own evidence section). The fix is order-tolerant because `waitFor` polls
on real wall-clock time rather than counting exactly two
`requestAnimationFrame` ticks — immune to the CI-load variance the root-cause
hypothesis names — and it still fails without `SETTLE_AFTER_RESTORE`: the
Drawer's own restore steals focus with nothing to correct it, so `waitFor`
times out. This worktree's tool policy allows no scoped vitest invocation
(only the full `scripts/conductor-gate.sh`), so the RED step was done by
code-reading rather than by running the old assertion under an injected
frame delay; the fix was confirmed GREEN via `conductor-gate.sh`
(636 files, 8775 tests, 0 failures).

**2026-12-07 — Implement, item 2.** Re-swept all 45 `document.activeElement`
reads in `TimelinePage.test.tsx` by reading each one's enclosing block (the
earlier pass matched bare `expect` lines by grep alone, which misses a
`waitFor(() => { ... })` wrapper opened on a prior line). Every read is
either inside `waitFor`, or a synchronous follow-on assertion on the same
tick immediately after a `waitFor` already resolved or a synchronous
`.focus()`/`.blur()` call — none depends on a fixed count of
`requestAnimationFrame` callbacks. The only other explicit fixed-frame flush
in the file (`:2696-2697`, two `requestAnimationFrame` promises) feeds a
`screen.queryByTestId` assertion about the responsive surface, not a focus
assertion, so it is out of this item's scope. No conversions were needed;
checked off. Item 3 (stability evidence, `verification.md`) is Verify's,
not Implement's.

**2026-12-07 — Verify, item 3.** Ran
`pnpm --dir apps/hospitality exec vitest run src/pages/TimelinePage.test.tsx`
25 times in a row: 25 of 25 passed, 0 failures. Recorded in
`verification.md`; checked off.

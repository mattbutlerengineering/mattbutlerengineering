---
stage: decompose
run: maintenance:chat-refused-step-reply
date: 2026-12-07
assumptions:
  - "Stage run inline by the autorun orchestrator (the run's $4.99 ceiling)."
  - "Three work items cover the chain; WO-0080 and WO-0081 from the reserved block stay unused. No tracker mirror (per the brief: no GitHub credential here)."
---

# Breakdown: say what was already saved when a later write step is refused

One milestone. TDD per item: failing test first, confirm RED, minimal
code, confirm GREEN. Sequenced from `architecture.md`; decisions are not
re-litigated here.

## Milestone: a textless, refused-after-save chat turn names the save

Demonstrable at the boundary: a route-level test posts the chat case
(step one saved, step two refused 4xx, no model text) and the `$genError`
line reads "The arrival was already saved. The rest of that change wasn't
made — check the timeline before trying again."

- [x] **WO-0077 — structured `saved` on write-failure results** —
      `services/agent/src/routes/gen-tool-support.ts`: `describeWriteFailure`
      includes `saved: ctx.saved` on every failure result when `ctx.saved`
      is set (refusal arms and the couldn't-act arm alike); prose unchanged.
  - Accept: `gen-tool-support.test.ts` pins a 4xx refusal with
    `saved: "The arrival"` returning `refused: true`, the existing error
    prose, and `saved: "The arrival"`; existing tests untouched and green.
  - Blocked by: —
- [ ] **WO-0078 — runner forwards `saved` on the failed write's
      `tool_status`** — `services/agent/src/routes/gen-runner.ts`: the
      `tool_status` complete event adds `saved` when the result reports
      failure (`resultReportsFailure`) and `output.saved` is a string;
      `GenStreamEvent` gains the optional field with a doc comment.
  - Accept: a `gen-runner` test drives a mocked write tool returning
    `{ error, refused: true, saved: "The arrival" }` and asserts the
    emitted event is `{ type: "tool_status", status: "complete", failed: true, saved: "The arrival" }`;
    the unsure-save tests stay green and unmodified.
  - Blocked by: WO-0077
- [ ] **WO-0079 — route guard answers with the save (the issue's Done)** —
      `services/agent/src/routes/gen-route-factory.ts`: ndjson guard
      remembers the last failed write's `saved`; on a textless finish,
      precedence unsure → partial save → generic; the thrown error carries
      the saved string as a field read by `generationFailureMessage`
      through the cause chain; new copy per architecture decision 3.
  - Accept: a `gen-route-factory.test.ts` zero-output-guard test drives
    the case through a registered route via `app.inject` — tools whose
    write result is `{ error: "... The arrival was already saved; ...", refused: true, saved: "The arrival" }`,
    no model text — and asserts the `$genError` line is exactly
    "The arrival was already saved. The rest of that change wasn't made —
    check the timeline before trying again."; a second test pins
    precedence (an `unsure` event still wins `UNSURE_SAVE_MESSAGE`); chat's
    `noOutputMessage` path for plain no-output stays green.
  - Blocked by: WO-0078

## Notes

- Gates per item: `pnpm --dir services/agent lint`, `typecheck`, `test`
  (worktree needs `pnpm bootstrap:worktree` first).
- The PR closes #11362; its work-order ids are WO-0077..WO-0079.

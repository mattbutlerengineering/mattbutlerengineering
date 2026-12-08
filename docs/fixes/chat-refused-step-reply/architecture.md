---
stage: architect
run: maintenance:chat-refused-step-reply
date: 2026-12-07
assumptions:
  - "Stage run inline by the autorun orchestrator (same reason as capture: the run's $4.99 ceiling)."
  - "No ADR written. The one design decision (an optional, additive `saved` field on the tool_status stream event) fails the protocol's ADR test: it is cheap to reverse (drop the field; existing clients ignore it) and unsurprising next to the existing `failed`/`unsure` flags. Recorded below instead. Reserved ADR-051 stays unused."
---

# Architecture: carry "what was already saved" to the route's no-output guard

Scaled to blast radius (one service, three files, copy plus one optional
event field). Predecessor: `defect.md` (the five-step chain; not restated).

## Decisions

1. **Structured, not parsed.** `describeWriteFailure`
   (`services/agent/src/routes/gen-tool-support.ts`) adds
   `saved?: string` to its failure results whenever `ctx.saved` is set —
   the same string the prose already embeds ("The arrival"). The runner
   and route never parse error prose; #11361's `startsWith`/`includes`
   matching is exactly the fragility this run is paying for.
2. **One new optional field on the stream event.** The `tool_status`
   "complete" event (`gen-runner.ts`, `GenStreamEvent`) gains
   `saved?: string`, set only when the result reports failure and carries
   a string `saved`. Additive; clients that ignore it behave as today.
   The existing `unsure` arm is untouched (out of scope per the brief).
3. **A third no-output vocabulary at the route.** The ndjson guard in
   `gen-route-factory.ts` already tracks `unsureSave`; it additionally
   remembers the last failed write's `saved`. On a textless finish the
   precedence is: unsure save (existing) → partial save (new) → generic
   no-output. The new `$genError` copy is:
   `"<saved> was already saved. The rest of that change wasn't made — check the timeline before trying again."`
   It names the save and does not invite a blind retry.
4. **The saved text travels on the thrown error, not module state.** The
   guard throws the no-output error with the saved string attached (a
   field on the error object, read by `generationFailureMessage` through
   the `toError` cause chain) — same pattern the "unconfirmed write"
   message-text branch uses today, minus string matching.

## Interfaces touched

- `gen-tool-support.ts` — `describeWriteFailure` result shape (internal).
- `gen-runner.ts` — `GenStreamEvent` `tool_status` variant (client-visible,
  additive) and the `tool-result` handler.
- `gen-route-factory.ts` — ndjson zero-output guard and
  `generationFailureMessage`.

## Out of scope (from the brief)

The unsure-save copy (#11361), the text-stream (`streamFormat: "text"`)
guard, client UI, other routes' copy.

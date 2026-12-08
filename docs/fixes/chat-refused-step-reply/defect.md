---
stage: capture
run: maintenance:chat-refused-step-reply
date: 2026-12-07
re-entry: architect
intake: #11362
assumptions:
  - "Stage run inline by the autorun orchestrator, not as a fresh subagent, to fit the run's $4.99 ceiling. Artifacts remain the only state between stages."
  - "re-entry: architect chosen over implement: the fix crosses three layers (tool support → runner stream event → route guard) and widens the client-visible GenStreamEvent shape, and the Owner reserved work-order ids for a breakdown. Decided without live user input."
  - "Evidence is read from code at this worktree's HEAD (dcad03089), as the issue itself directs ('Read from code; the route case was not run'). No live reproduction was performed: this environment has no running service and no GitHub credential."
---

# Defect: a refused second step of a multi-step chat write loses what step one saved

## Defect

A multi-step chat write (e.g. seat a walk-in: save the arrival, then the
table) can have its first step save and its second step refused by the
server with a 4xx. When the model then writes no text, the route's
no-output guard answers with the ordinary no-answer copy — chat's
"I don't have an answer for that yet. Try asking again or rephrasing."
(`services/agent/src/routes/gen-agent.ts:128`). Staff are invited to retry
a write whose first step already committed, and nothing tells them what
was already saved.

## Reproduction / evidence (code read, HEAD dcad03089)

The chain, step by step:

1. `services/agent/src/routes/gen-tool-support.ts:186-202`
   (`describeWriteFailure`): a 4xx refusal with `saved` set returns
   `{ refused: true, error: "<detail> <saved> was already saved; check the timeline before trying again." }`.
   The saved context lives only inside the error string. `saved` is "what
   an earlier step of a multi-write tool already saved" (`:173-174`).
2. `services/agent/src/routes/gen-runner.ts:59-65`
   (`resultReportsUnsureSave`): matches only `"Couldn't confirm"` shapes —
   PR #11361's fix for the _unconfirmed_ step. A refusal's error matches
   neither arm, so the `tool_status` event at `:372-378` carries
   `failed: true` and no `unsure`.
3. `services/agent/src/routes/gen-route-factory.ts:134-135`
   (`isVisibleGenEvent`): a failed write `tool_status` is not visible
   output. With no model text, `emitted` stays false.
4. `gen-route-factory.ts:580`:
   `if (!emitted) throw unsureSave ? unsureSaveError() : emptyOutputError()`
   — the refusal case takes `emptyOutputError()`.
5. `gen-route-factory.ts:153-156` (`generationFailureMessage`): the
   `"no output"` branch answers `noOutputMessage` — the try-again copy.

PR #11361 pinned steps 2 and 4 for the _unsure_ arm at the runner and
factory level (`gen-runner.unsure-save.test.ts`,
`gen-route-factory.test.ts` zero-output guard), but no test drives the
_refused-after-save_ case, and none drives it through the route.

## Root-cause hypothesis

The no-output guard has two vocabularies — unsure save and generic
no-output. A definite refusal after a partial save is a third case it
cannot express, because what was already saved travels only as prose
inside the tool result's error string and is dropped before the guard
runs.

## Blast radius

`services/agent` chat path only. On the wire: one `$genError` line's copy
and (per the likely fix) an optional field on the `tool_status` stream
event — additive, ignorable by existing clients. No schema, DB, or
endpoint changes. The unsure-save path (#11361) keeps its copy.

## Done (from issue #11362)

- A test drives that case through the route.
- The reply says what was already saved.

# Autorun brief — chat-refused-step-reply

stop-after: decompose

## What and why

Maintenance run for issue #11362 (follow-up from #11324 / PR #11361; read
from code — the route case was not run). If the first step of a multi-step
chat write saves, the server refuses the second step with a 4xx, and the
model writes no text, staff get the ordinary no-answer, try-again message.
The reply must instead say what was already saved.

## Run scale and entry

- Maintenance run, slug `chat-refused-step-reply`, directory
  `docs/fixes/chat-refused-step-reply/`.
- Enters at capture. Re-entry depth is capture's decision; the Owner
  reserved work-order ids, so `re-entry: architect` (architecture.md +
  breakdown.md chain) is expected. `stop-after: decompose` is on that
  ladder.

## Done criteria (from the issue, verbatim scope)

- A test drives that case through the route (not only the runner).
- The reply says what was already saved.

## Scope boundaries

- In: `services/agent` chat path — write-failure wording support
  (`gen-tool-support.ts`), the runner's stream events (`gen-runner.ts`),
  and the route factory's no-output guard (`gen-route-factory.ts`); a
  route-level test.
- Out: the already-shipped unsure-save path's copy (#11361), client UI
  changes, any other route's copy, new endpoints, schema or DB changes.

## Reserved ids

- ADR: 051 only, and only if a decision passes the protocol's ADR test.
- Work orders: WO-0077 through WO-0081. If the block runs out, stop.

## Tracker

- Intake: issue #11362 seeds `defect.md` (`intake: #11362`). No other
  tracker interaction: no mirroring of work items to issues (this
  environment carries no GitHub credential; `gh` is unavailable).

## Release authorization

- None. Prepare-and-stop would apply, but the run stops after Decompose
  (blueprint gate) regardless. Never push; never open a PR from here —
  the PR body is kept in `pr-body.md` at the worktree root, uncommitted.

## Operate

operate: skip — the run stops at the blueprint gate; no retro this run.

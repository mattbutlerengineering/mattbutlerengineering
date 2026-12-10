---
stage: decompose
run: feature:floor-plan-chat
date: 2026-11-29
assumptions:
  [
    "Unattended run: every answer comes from autorun-brief.md, prd.md, ux.md and architecture.md; no live user input",
    "No docs/factory/decompose-lessons.jsonl exists in the repo, so no past lessons were applied",
    "Every item is tagged (tracker: #10620) because the brief seeds the whole run from that issue, including Owner decision items",
    "Each item is written test first (RED then GREEN) per the repo's TDD mandate, so the failing test is part of each item's Accept line rather than a separate item",
    "Owner decisions of 2026-11-29 are applied: refuse the whole proposal while any row is blocked; tables only; seats-below-party rule confirmed; image import has its own $2 per day budget; the configured model claude-haiku-5-5 is reused; vendor terms stay Owner-blocked",
    "The 10-image spike runs on a throwaway script with the author's own images on the configured model; it needs only a few cents of spend",
  ]
---

# Breakdown: Floor plan by chat and by photo

Progress lives in the checkboxes below. Implement checks items off as their
acceptance criteria are met. Chat edits (Milestones 1 to 3) never depend on image
import, so they ship before the image half. Items marked **BLOCKED ON OWNER**
wait for the Owner's answer and must not be started or labelled `ready`.

**Scope narrowed 2026-12-07 (Owner, this session):** this run builds chat edits only: the ux.md correction and Milestones 1 to 3 (13 items). The 12 image-import items are marked DEFERRED, carry no checkbox and are not part of this run.

Count: 25 work items in five milestones. 2 are blocked on the Owner (vendor terms, and the enablement gate that waits on the same answer); 1 decision gate (the spike) returns to the Owner if it fails.

## Milestone 0: Open Owner answer and unverified facts

Nothing demonstrable ships here. The Owner settled partial apply, scope, the seats rule, the import budget and the model on 2026-11-29 (applied in the items below); what is left is the vendor terms answer and one fact check. They are cheap and can run in parallel with Milestone 1.

- DEFERRED: **Verify the DigitalOcean gateway request-size limit for a 10 MB body** — upload a 10 MB body to a deployed agent service environment. (tracker: #10620)
  - Accept: the result (accepted, or the observed limit) is recorded in Notes; if the gateway refuses 10 MB, a design gap is logged for Architect
  - Blocked by: **Add the 10 MB body limit and pre-model checks to `POST /api/gen/floor-plan-import`** (needs a route to hit)
- DEFERRED: **Confirm Anthropic's retention and training terms for API inputs** — **BLOCKED ON OWNER.** The Owner confirms the terms for customers' floor plan images and records the answer in #10620. (tracker: #10620)
  - Accept: the terms and the Owner's acceptance are recorded in #10620 before the import flag is turned on
  - Blocked by: —
- [x] **Correct ux.md's description of Apply** — edit `docs/features/floor-plan-chat/ux.md` so Apply reads: the editor draft holds table positions only; add, delete and seat edits are immediate per-table API calls; Apply is a server write to the proposal endpoint, then a refetch and a `synced` draft action (architecture.md). (tracker: #10620)
  - Accept: ux.md no longer says Apply writes into the draft with autosave persisting it; a grep of ux.md for the draft-and-autosave claim finds nothing; change is its own docs commit
  - Blocked by: —

## Milestone 1: Reservation-safe apply endpoint (demonstrable by API call)

- [x] **Extract the upcoming-reservation rule into one exported function** — move the rule `floorPlanService.delete` uses (status not in CANCELLED, NO_SHOW, COMPLETED and endTime later than now) into one function both callers use. (tracker: #10620)
  - Accept: a test fails first, then passes, for a seated in-progress booking (blocks), a cancelled booking (does not block) and a past booking (does not block); the existing `floorPlanService.delete` tests still pass unchanged
  - Blocked by: —
- [x] **Proposal checker: per-row ok or blocked with bookings** — in the reservations service, decide each row `ok` or `blocked` (`has_upcoming`, `seats_below_party`; the seats rule is confirmed by the Owner) and return the `Blocked[]` shape with reservation id, guest name, date, start time and party size. (tracker: #10620)
  - Accept: tests cover remove and move of a table with and without upcoming bookings, and seats reduced below an upcoming party size (blocked) versus at or above it (ok); each blocked entry lists every affected booking
  - Blocked by: **Extract the upcoming-reservation rule into one exported function**
- [x] **`POST /api/v1/floor-plans/:id/proposal` with `dryRun: true`** — `requireAuth`, `venueScoped`, max 60 rows, returns `{ applied: [], blocked }` and writes nothing. (tracker: #10620)
  - Accept: tests show 200 with blocked list, 400 on a bad row, a duplicate venue table name or more than 60 rows, 404 for a plan in another venue, and an unchanged database after the call
  - Blocked by: **Proposal checker: per-row ok or blocked with bookings**
- [x] **Apply endpoint writes: one transaction under a plan-row lock** — with `dryRun` false, recheck under `FOR UPDATE` on the plan row and write all rows or none; 409 `blocked`, 409 `stale` on a `baseUpdatedAt` mismatch; remove hard-deletes a table with no history, otherwise detaches and deactivates it. (tracker: #10620)
  - Accept: tests show all-or-nothing on a mid-batch failure, a booking created between dry run and apply returns 409 `blocked` with nothing written, a changed table returns 409 `stale`, a table with history is deactivated not deleted, and repeating the same adds fails on the name check without duplicating
  - Blocked by: **`POST /api/v1/floor-plans/:id/proposal` with `dryRun: true`**

## Milestone 2: Chat proposes floor plan edits (demonstrable in the agent stream)

- [x] **Grid placer for new tables** — pure function that returns the first free grid cell scanning left to right then top to bottom, sized from `SHAPE_DEFAULTS`. (tracker: #10620)
  - Accept: unit tests for an empty plan, a partly full plan and a full row wrapping to the next row, and for a plan with no free cell returning a clear error
  - Blocked by: —
- [x] **`propose_floor_plan_changes` read-only tool** — in `gen-agent-floor-plan-tools.ts`; maps name-based ops to id-based rows, places adds with the grid placer, calls the checker with `dryRun: true`, returns the `Proposal`; not in `GEN_WRITE_TOOL_NAMES`. (tracker: #10620)
  - Accept: tests show a valid proposal, `{ executed: false, error }` for an unknown or ambiguous table name, more than 40 ops, and no floor plan focus (pointing to the editor); the tool writes nothing; the model never supplies x or y
  - Blocked by: **Grid placer for new tables**, **`POST /api/v1/floor-plans/:id/proposal` with `dryRun: true`**
- [x] **`floor_plan_proposal` stream event and prompt update** — `gen-runner.ts` emits the event as it does `onboarding_patch`; `gen-agent-prompt.ts` stops saying layout editing stays in the editor, for the editor page only; focus plan id is passed into `createAgentTools`. (tracker: #10620)
  - Accept: a runner test shows the event emitted with the proposal payload; a prompt test shows the editor-page prompt names the proposal tool and other pages keep the old line
  - Blocked by: **`propose_floor_plan_changes` read-only tool**

## Milestone 3: Preview and approve in the editor (demo step two works end to end)

- [x] **Proposal store and `FloorPlanProposalProvider`** — in `DashboardLayout` above `ChatPanel` and the routed page; `tapProposals` wraps the chat `ChatStreamFn` in `useRefreshingChatStream.ts`, strips `floor_plan_proposal` events from what `ChatPanel` sees and publishes them; a new proposal replaces the open one. (tracker: #10620)
  - Accept: tests show the event reaches the store and not `ChatPanel`, other events pass through unchanged, and a second proposal replaces the first
  - Blocked by: **`floor_plan_proposal` stream event and prompt update**
- [x] **Ghost layer in `FloorPlanCanvas`** — read-only SVG after the tables, `pointer-events: none`, outline styles for add, change and remove from ux.md. (tracker: #10620)
  - Accept: component test shows ghosts render for each row kind and receive no pointer events; ghosts do not change the draft
  - Blocked by: **Proposal store and `FloorPlanProposalProvider`**
- [x] **Proposal panel with per-row checkboxes, Blocked list and Discard** — on `FloorPlanEditorPage`; while any row is blocked Apply is disabled and says why, and each blocked row shows its fix guidance (`has_upcoming`: move or cancel the listed bookings, or ask chat to leave that table alone; `seats_below_party`: keep seats at or above the party size, or move the booking first) per ADR-044; Rialto components only; keyboard operable, labelled, 44px targets; a row whose `updatedAt` differs shows "Changed since proposed" and unchecks. (tracker: #10620)
  - Accept: component tests show rows toggle by keyboard, the Blocked list shows each booking and its guidance, Apply is disabled while any row is blocked, Discard clears the proposal and leaves the plan unchanged, a stale row unchecks; the repo's Rialto UI checks pass
  - Blocked by: **Proposal store and `FloorPlanProposalProvider`**
- [x] **Apply: send checked rows, refetch, dispatch `synced`** — hook to the proposal endpoint; on 409 `blocked` move those rows to Blocked (Apply disabled, nothing saved, guidance shown), on 409 `stale` mark the rows and let the manager retry; on success invalidate the plan query and dispatch `synced`. (tracker: #10620)
  - Accept: tests show only checked rows are sent, success refetches and clears the proposal, 409 `blocked` moves rows to Blocked with Apply disabled and nothing saved, and an unchecked row is never written
  - Blocked by: **Proposal panel with per-row checkboxes, Blocked list and Discard**, **Apply endpoint writes: one transaction under a plan-row lock**, **Correct ux.md's description of Apply**
- [x] **E2E: "make the patio tables 2-tops", preview, approve, reject** — Playwright spec for the chat half of the demo, covering a blocked table. (tracker: #10620)
  - Accept: the spec passes in CI and is picked up by the functional list in `rialto-web-e2e.yml` conventions for hospitality e2e; rejecting leaves the saved plan unchanged; a table with an upcoming booking shows in Blocked with Apply disabled and nothing saved
  - Blocked by: **Apply: send checked rows, refetch, dispatch `synced`**

## Milestone 4: Image import (demo step one; ships after Milestone 3, gated by the kill test)

- DEFERRED: **Run the 10-image spike (kill test)** — throwaway script outside the production routes, 10 real floor plan images, on the configured model (`claude-haiku-5-5`); measure cost per image and the number reaching an approved bookable plan in under 5 minutes with at most 20 percent of tables fixed by hand. (tracker: #10620)
  - Accept: results table (image, tables found, tables fixed, minutes, cost) recorded in Notes; 7 or more passing continues the milestone; fewer than 7 stops it and returns to the Owner (decision gate: no switch to a pricier model without the Owner's answer); observed cost per image compared with the $0.10 cap
  - Blocked by: —
  - Run (harness from #11669, which replaces the throwaway script): from `services/agent`, with the images in a directory outside the repo and none committed:

    ```bash
    RUN_FLOOR_PLAN_SPIKE=1 FLOOR_PLAN_SPIKE_DIR=/abs/path/to/images ANTHROPIC_API_KEY=... \
      pnpm exec vitest run src/routes/floor-plan-image-spike.live.test.ts
    ```

    It prints one row per PNG, JPEG or WebP file (tables found, cost, whether the cost is over $0.10). Fill in "Tables fixed by hand" and "Minutes", then paste the table into Notes.

- DEFERRED: **Add image input to the configured model call** — reuse the configured provider and model (`claude-haiku-5-5`, #6948) and its rates in `gen-stream.ts`; add an image part to the AI SDK call with a Zod structured output. (tracker: #10620)
  - Accept: a test fails first, then passes, showing the call carries an image part and the cost uses the existing `GEN_PRICING`; the spike confirms the model reads images
  - Blocked by: **Run the 10-image spike (kill test)**
- DEFERRED: **Image-to-canvas mapper** — pure `mapImageTablesToCanvas(rows, plan, existingNames)`: contain-fit and centre the image aspect ratio, convert fractions, clamp, snap to `gridSize`, clamp table size to `SHAPE_DEFAULTS`, default seats from size, unique names. (tracker: #10620)
  - Accept: unit tests with no model or HTTP types for a wide and a tall image, edge clamping, grid snapping, a label clashing with an existing table name (falls to next free `T<n>`) and seats defaulting when null
  - Blocked by: —
- DEFERRED: **Cost plumbing changes** — extract `enforceSpendCeiling` into `services/gen-spend-guard.ts` (the factory imports it back); keep `logGenCost` and `genCostMicroUsd` on the configured model (no `modelId` or pricing argument). (tracker: #10620)
  - Accept: existing gen route tests pass unchanged; new tests show the import label logs `GEN_MODEL_ID` with the import cost label
  - Blocked by: —
- DEFERRED: **Own daily budget for image import** — a new env var read in the import route (for example `GEN_IMPORT_DAILY_CEILING_USD`, default 2) with its own spend window, separate from `GEN_DAILY_CEILING_USD` ($0.50 per day), which stays unchanged; the per-import cap stays $0.10. (tracker: #10620)
  - Accept: a test written first shows imports blocked with a 503 `gen-import-budget-reached` once $2 per day is spent, import spend does not count toward the shared ceiling, shared-ceiling spend does not count toward the import budget, and the shared ceiling default is untouched
  - Blocked by: **Cost plumbing changes**
- DEFERRED: **Add the 10 MB body limit and pre-model checks to `POST /api/gen/floor-plan-import`** — raw body parser for `image/png`, `image/jpeg`, `image/webp`, route-level `bodyLimit` of 10 MB, plan read with the caller's token, content-type allow-list, magic-byte check, size check. (tracker: #10620)
  - Accept: tests show 415 for a PDF and for a PNG-labelled file with other bytes, 413 over 10 MB, 404 for a plan in another venue, and that the model is never called in any of those cases
  - Blocked by: **Cost plumbing changes**
- DEFERRED: **Import route model call, cap bound and result lines** — one model call with a Zod structured output, output tokens bounded so `inputBound x inputRate + maxOutputTokens x outputRate <= $0.10`, 10 s keep-alive pulse, 90 s timeout, one result line (`proposal`, `no_tables`, `too_many_tables` over 60, `over_cap`, `unreadable`), checker run with `dryRun: true`, 10 per user per hour, worst-case charge on failure, image bytes never logged or stored. (tracker: #10620)
  - Accept: tests with a stubbed model show each result kind and its HTTP behaviour, nothing saved on any non-proposal kind, an over-cap run drops its rows, the cost log label `gen-floor-plan-import cost log` carries token counts only, the import budget returns 503 `gen-import-budget-reached` before any model call, and the agent's Sentry config is confirmed to drop request bodies
  - Blocked by: **Add image input to the configured model call**, **Own daily budget for image import**, **Image-to-canvas mapper**, **Add the 10 MB body limit and pre-model checks to `POST /api/gen/floor-plan-import`**, **Proposal checker: per-row ok or blocked with bookings**
- DEFERRED: **Import Dialog in the editor** — Rialto `Dialog` and `FileUpload`, client-side type and size message, maps each result kind and 503 or 429 to its own message (`daily_limit`, `unreadable` for 502), publishes a proposal into the same store; the panel marks it approximate. (tracker: #10620)
  - Accept: component tests show a distinct message for wrong type, over 10 MB, no tables, too many tables, over cap, daily limit and unreadable; a proposal opens the existing panel; Rialto UI checks pass
  - Blocked by: **Import route model call, cap bound and result lines**, **Proposal panel with per-row checkboxes, Blocked list and Discard**
- DEFERRED: **Image import feature flag, off until the Owner records vendor terms** — **BLOCKED ON OWNER.** Image import entry point and route ship behind a flag that stays OFF until the Owner records Anthropic's retention and training answer in #10620. (tracker: #10620)
  - Accept: a test shows the entry point is hidden and the route refuses with the flag off; the flag is turned on only after the answer is recorded in #10620
  - Blocked by: **Confirm Anthropic's retention and training terms for API inputs**, **Import Dialog in the editor**
- DEFERRED: **E2E: upload an image, review, approve, then ask for "2-tops"** — Playwright spec for the full demo with the model stubbed. (tracker: #10620)
  - Accept: the spec passes in CI; only checked tables are saved; a rejected import leaves the plan unchanged
  - Blocked by: **Import Dialog in the editor**, **Apply: send checked rows, refetch, dispatch `synced`**

## Design gaps found

none. A gateway limit under 10 MB, if found, is routed to Architect.

## Notes

- Tracker: no GitHub issue was created, edited or labelled and no item was published to the tracker. Filing child issues waits for the Owner's review of this breakdown. Items carry `(tracker: #10620)` only to record the seed.
- Items blocked on the Owner: Confirm Anthropic's retention and training terms (answer goes in #10620); Image import feature flag (enablement gate, waits on the same answer). The spike is a decision gate: if it fails, stop and return to the Owner. Items that wait on a deployed environment: Verify the DigitalOcean gateway request-size limit.
- Chat-edit work (Milestones 1 to 3) has no dependency on image import and can ship first.

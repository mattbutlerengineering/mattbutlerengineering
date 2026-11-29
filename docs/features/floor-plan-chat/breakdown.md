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
    "Seats-below-party rule is built as architecture.md specifies, behind the single checker function, so the Owner decision on it can be applied by editing one rule",
    "Partial apply is built as architecture.md specifies (client holds blocked rows out); the strict alternative is a client-only change after the Owner decides",
    "The 10-image spike runs on a throwaway script with the author's own images on any candidate model, so it is not blocked on the model decision; it needs only a few cents of spend",
  ]
---

# Breakdown: Floor plan by chat and by photo

Progress lives in the checkboxes below. Implement checks items off as their
acceptance criteria are met. Chat edits (Milestones 1 to 3) never depend on the
vision model, so they ship before the image half. Items marked **BLOCKED ON
OWNER** wait for the Owner's answer and must not be started or labelled `ready`.

## Milestone 0: Owner decisions and unverified facts

Nothing demonstrable ships here; these settle spend, vendor and scope questions so later items are not built on guesses. They are cheap and can run in parallel with Milestone 1.

- [ ] **Decide: partial apply or refuse the whole proposal** — **BLOCKED ON OWNER.** Choose whether a proposal with blocked rows applies the unblocked rows (design in architecture.md, matches ux.md walkthrough 4) or is refused whole while any row is blocked (PRD wording). (tracker: #10620)
  - Accept: the Owner's answer is recorded in Notes; if "refuse whole", the panel item below is amended to disable Apply while any row is blocked (a client-only change)
  - Blocked by: —
- [ ] **Decide: scope of floor plan items and the wider block rule** — **BLOCKED ON OWNER.** Choose (a) tables only for release 1, or add walls and sections to the row type; and (b) whether the block rule also blocks reducing seats below an upcoming party size (architecture.md assumes yes). (tracker: #10620)
  - Accept: both answers recorded in Notes; if walls or sections are wanted, a design gap is logged and routed to Architect; if the seats rule is rejected, the seats rule in the checker item is removed
  - Blocked by: —
- [ ] **Decide: raise `GEN_DAILY_CEILING_USD`** — **BLOCKED ON OWNER.** The default is $0.50 per UTC day for the whole service; five $0.10 imports would shut off every gen route. Choose the new ceiling or accept the risk. (tracker: #10620)
  - Accept: the chosen value is recorded in Notes and set in the deploy configuration before the image route ships
  - Blocked by: —
- [ ] **Verify the DigitalOcean gateway request-size limit for a 10 MB body** — upload a 10 MB body to a deployed agent service environment. (tracker: #10620)
  - Accept: the result (accepted, or the observed limit) is recorded in Notes; if the gateway refuses 10 MB, a design gap is logged for Architect
  - Blocked by: **Add the 10 MB body limit and pre-model checks to `POST /api/gen/floor-plan-import`** (needs a route to hit)
- [ ] **Confirm the model vendor's retention terms for customer images** — **BLOCKED ON OWNER.** Read the chosen vendor's API terms for image retention and training use; the Owner accepts or rejects sending customers' floor plan images to it. (tracker: #10620)
  - Accept: the terms and the Owner's acceptance are recorded in Notes before the import route is enabled in production
  - Blocked by: **Set the vision model id and per-token rates in `GEN_VISION_MODELS`**
- [ ] **Correct ux.md's description of Apply** — edit `docs/features/floor-plan-chat/ux.md` so Apply reads: the editor draft holds table positions only; add, delete and seat edits are immediate per-table API calls; Apply is a server write to the proposal endpoint, then a refetch and a `synced` draft action (architecture.md). (tracker: #10620)
  - Accept: ux.md no longer says Apply writes into the draft with autosave persisting it; a grep of ux.md for the draft-and-autosave claim finds nothing; change is its own docs commit
  - Blocked by: —

## Milestone 1: Reservation-safe apply endpoint (demonstrable by API call)

- [ ] **Extract the upcoming-reservation rule into one exported function** — move the rule `floorPlanService.delete` uses (status not in CANCELLED, NO_SHOW, COMPLETED and endTime later than now) into one function both callers use. (tracker: #10620)
  - Accept: a test fails first, then passes, for a seated in-progress booking (blocks), a cancelled booking (does not block) and a past booking (does not block); the existing `floorPlanService.delete` tests still pass unchanged
  - Blocked by: —
- [ ] **Proposal checker: per-row ok or blocked with bookings** — in the reservations service, decide each row `ok` or `blocked` (`has_upcoming`, `seats_below_party`) and return the `Blocked[]` shape with reservation id, guest name, date, start time and party size. (tracker: #10620)
  - Accept: tests cover remove and move of a table with and without upcoming bookings, and seats reduced below an upcoming party size (blocked) versus at or above it (ok); each blocked entry lists every affected booking
  - Blocked by: **Extract the upcoming-reservation rule into one exported function**
- [ ] **`POST /api/v1/floor-plans/:id/proposal` with `dryRun: true`** — `requireAuth`, `venueScoped`, max 60 rows, returns `{ applied: [], blocked }` and writes nothing. (tracker: #10620)
  - Accept: tests show 200 with blocked list, 400 on a bad row, a duplicate venue table name or more than 60 rows, 404 for a plan in another venue, and an unchanged database after the call
  - Blocked by: **Proposal checker: per-row ok or blocked with bookings**
- [ ] **Apply endpoint writes: one transaction under a plan-row lock** — with `dryRun` false, recheck under `FOR UPDATE` on the plan row and write all rows or none; 409 `blocked`, 409 `stale` on a `baseUpdatedAt` mismatch; remove hard-deletes a table with no history, otherwise detaches and deactivates it. (tracker: #10620)
  - Accept: tests show all-or-nothing on a mid-batch failure, a booking created between dry run and apply returns 409 `blocked` with nothing written, a changed table returns 409 `stale`, a table with history is deactivated not deleted, and repeating the same adds fails on the name check without duplicating
  - Blocked by: **`POST /api/v1/floor-plans/:id/proposal` with `dryRun: true`**

## Milestone 2: Chat proposes floor plan edits (demonstrable in the agent stream)

- [ ] **Grid placer for new tables** — pure function that returns the first free grid cell scanning left to right then top to bottom, sized from `SHAPE_DEFAULTS`. (tracker: #10620)
  - Accept: unit tests for an empty plan, a partly full plan and a full row wrapping to the next row, and for a plan with no free cell returning a clear error
  - Blocked by: —
- [ ] **`propose_floor_plan_changes` read-only tool** — in `gen-agent-floor-plan-tools.ts`; maps name-based ops to id-based rows, places adds with the grid placer, calls the checker with `dryRun: true`, returns the `Proposal`; not in `GEN_WRITE_TOOL_NAMES`. (tracker: #10620)
  - Accept: tests show a valid proposal, `{ executed: false, error }` for an unknown or ambiguous table name, more than 40 ops, and no floor plan focus (pointing to the editor); the tool writes nothing; the model never supplies x or y
  - Blocked by: **Grid placer for new tables**, **`POST /api/v1/floor-plans/:id/proposal` with `dryRun: true`**
- [ ] **`floor_plan_proposal` stream event and prompt update** — `gen-runner.ts` emits the event as it does `onboarding_patch`; `gen-agent-prompt.ts` stops saying layout editing stays in the editor, for the editor page only; focus plan id is passed into `createAgentTools`. (tracker: #10620)
  - Accept: a runner test shows the event emitted with the proposal payload; a prompt test shows the editor-page prompt names the proposal tool and other pages keep the old line
  - Blocked by: **`propose_floor_plan_changes` read-only tool**

## Milestone 3: Preview and approve in the editor (demo step two works end to end)

- [ ] **Proposal store and `FloorPlanProposalProvider`** — in `DashboardLayout` above `ChatPanel` and the routed page; `tapProposals` wraps the chat `ChatStreamFn` in `useRefreshingChatStream.ts`, strips `floor_plan_proposal` events from what `ChatPanel` sees and publishes them; a new proposal replaces the open one. (tracker: #10620)
  - Accept: tests show the event reaches the store and not `ChatPanel`, other events pass through unchanged, and a second proposal replaces the first
  - Blocked by: **`floor_plan_proposal` stream event and prompt update**
- [ ] **Ghost layer in `FloorPlanCanvas`** — read-only SVG after the tables, `pointer-events: none`, outline styles for add, change and remove from ux.md. (tracker: #10620)
  - Accept: component test shows ghosts render for each row kind and receive no pointer events; ghosts do not change the draft
  - Blocked by: **Proposal store and `FloorPlanProposalProvider`**
- [ ] **Proposal panel with per-row checkboxes, Blocked list and Discard** — on `FloorPlanEditorPage`; Rialto components only; keyboard operable, labelled, 44px targets; a row whose `updatedAt` differs shows "Changed since proposed" and unchecks. (tracker: #10620)
  - Accept: component tests show rows toggle by keyboard, the Blocked list shows each booking, Discard clears the proposal and leaves the plan unchanged, a stale row unchecks; the repo's Rialto UI checks pass
  - Blocked by: **Proposal store and `FloorPlanProposalProvider`**, **Decide: partial apply or refuse the whole proposal**
- [ ] **Apply: send checked rows, refetch, dispatch `synced`** — hook to the proposal endpoint; on 409 `blocked` or `stale` move those rows to Blocked or stale and let the manager retry; on success invalidate the plan query and dispatch `synced`. (tracker: #10620)
  - Accept: tests show only checked rows are sent, success refetches and clears the proposal, 409 `blocked` moves rows to Blocked with nothing saved, and an unchecked row is never written
  - Blocked by: **Proposal panel with per-row checkboxes, Blocked list and Discard**, **Apply endpoint writes: one transaction under a plan-row lock**, **Correct ux.md's description of Apply**
- [ ] **E2E: "make the patio tables 2-tops", preview, approve, reject** — Playwright spec for the chat half of the demo, covering a blocked table. (tracker: #10620)
  - Accept: the spec passes in CI and is picked up by the functional list in `rialto-web-e2e.yml` conventions for hospitality e2e; rejecting leaves the saved plan unchanged; a table with an upcoming booking shows in Blocked
  - Blocked by: **Apply: send checked rows, refetch, dispatch `synced`**

## Milestone 4: Image import (demo step one; ships after Milestone 3, gated by the kill test)

- [ ] **Run the 10-image spike (kill test)** — throwaway script outside the production routes, 10 real floor plan images, on any candidate vision model; measure cost per image and the number reaching an approved bookable plan in under 5 minutes with at most 20 percent of tables fixed by hand. (tracker: #10620)
  - Accept: results table (image, tables found, tables fixed, minutes, cost) recorded in Notes; 7 or more passing continues the milestone; fewer than 7 stops it and reports to the Owner to kill or re-scope; observed cost per image compared with the $0.10 cap
  - Blocked by: —
- [ ] **Set the vision model id and per-token rates in `GEN_VISION_MODELS`** — **BLOCKED ON OWNER.** A spend and vendor decision: the repo configures only `claude-haiku-5-5` and `gemini-3.1-flash-lite`, neither named vision-capable. Add `GEN_VISION_MODELS` keyed by provider with a pricing row that fails at module load if missing, like `GEN_MODEL_PRICING`. (tracker: #10620)
  - Accept: the Owner's model choice is recorded in Notes; a test shows module load throws when a vision model has no pricing row; the chosen rates match the vendor's published price
  - Blocked by: **Run the 10-image spike (kill test)**
- [ ] **Image-to-canvas mapper** — pure `mapImageTablesToCanvas(rows, plan, existingNames)`: contain-fit and centre the image aspect ratio, convert fractions, clamp, snap to `gridSize`, clamp table size to `SHAPE_DEFAULTS`, default seats from size, unique names. (tracker: #10620)
  - Accept: unit tests with no model or HTTP types for a wide and a tall image, edge clamping, grid snapping, a label clashing with an existing table name (falls to next free `T<n>`) and seats defaulting when null
  - Blocked by: —
- [ ] **Cost plumbing changes** — extract `enforceSpendCeiling` into `services/gen-spend-guard.ts` (the factory imports it back); give `logGenCost` an optional `modelId`; make `genCostMicroUsd` take pricing as an argument defaulting to `GEN_PRICING`. (tracker: #10620)
  - Accept: existing gen route tests pass unchanged; new tests show the import label logs the vision model id and the default path still logs `GEN_MODEL_ID`
  - Blocked by: —
- [ ] **Add the 10 MB body limit and pre-model checks to `POST /api/gen/floor-plan-import`** — raw body parser for `image/png`, `image/jpeg`, `image/webp`, route-level `bodyLimit` of 10 MB, plan read with the caller's token, content-type allow-list, magic-byte check, size check. (tracker: #10620)
  - Accept: tests show 415 for a PDF and for a PNG-labelled file with other bytes, 413 over 10 MB, 404 for a plan in another venue, and that the model is never called in any of those cases
  - Blocked by: **Cost plumbing changes**
- [ ] **Import route model call, cap bound and result lines** — one vision call with a Zod structured output, output tokens bounded so `inputBound x inputRate + maxOutputTokens x outputRate <= $0.10`, 10 s keep-alive pulse, 90 s timeout, one result line (`proposal`, `no_tables`, `too_many_tables` over 60, `over_cap`, `unreadable`), checker run with `dryRun: true`, 10 per user per hour, worst-case charge on failure, image bytes never logged or stored. (tracker: #10620)
  - Accept: tests with a stubbed model show each result kind and its HTTP behaviour, nothing saved on any non-proposal kind, an over-cap run drops its rows, the cost log label `gen-floor-plan-import cost log` carries token counts only, the daily ceiling returns 503 `gen-spend-ceiling-reached` before any model call, and the agent's Sentry config is confirmed to drop request bodies
  - Blocked by: **Set the vision model id and per-token rates in `GEN_VISION_MODELS`**, **Image-to-canvas mapper**, **Add the 10 MB body limit and pre-model checks to `POST /api/gen/floor-plan-import`**, **Proposal checker: per-row ok or blocked with bookings**
- [ ] **Import Dialog in the editor** — Rialto `Dialog` and `FileUpload`, client-side type and size message, maps each result kind and 503 or 429 to its own message (`daily_limit`, `unreadable` for 502), publishes a proposal into the same store; the panel marks it approximate. (tracker: #10620)
  - Accept: component tests show a distinct message for wrong type, over 10 MB, no tables, too many tables, over cap, daily limit and unreadable; a proposal opens the existing panel; Rialto UI checks pass
  - Blocked by: **Import route model call, cap bound and result lines**, **Proposal panel with per-row checkboxes, Blocked list and Discard**
- [ ] **Raise the daily ceiling and confirm vendor terms before enabling in production** — apply the Owner's two decisions. (tracker: #10620)
  - Accept: `GEN_DAILY_CEILING_USD` is set to the Owner's value in the deploy configuration and the vendor terms acceptance is recorded in Notes; until both hold, the import entry point stays hidden
  - Blocked by: **Decide: raise `GEN_DAILY_CEILING_USD`**, **Confirm the model vendor's retention terms for customer images**
- [ ] **E2E: upload an image, review, approve, then ask for "2-tops"** — Playwright spec for the full demo with the model stubbed. (tracker: #10620)
  - Accept: the spec passes in CI; only checked tables are saved; a rejected import leaves the plan unchanged
  - Blocked by: **Import Dialog in the editor**, **Apply: send checked rows, refetch, dispatch `synced`**

## Design gaps found

none. The Owner decisions above may open one (walls and sections, or a gateway limit under 10 MB); each is routed to Architect if it does.

## Notes

- Tracker: no GitHub issue was created, edited or labelled and no item was published to the tracker. Filing child issues waits for the Owner's review of this breakdown. Items carry `(tracker: #10620)` only to record the seed.
- Items blocked on the Owner: Decide partial apply; Decide scope and wider block rule; Decide daily ceiling; Confirm vendor retention terms; Set the vision model id and rates. Items that wait on a deployed environment: Verify the DigitalOcean gateway request-size limit.
- Chat-edit work (Milestones 1 to 3) has no dependency on the vision model and can ship first.

---
stage: architect
run: feature:floor-plan-chat
date: 2026-11-29
assumptions:
  [
    "Unattended run: every answer comes from autorun-brief.md, idea.md, prd.md, ux.md and the origin/main code; the local checkout was not trusted",
    "Rows per proposal capped at 40 for chat edits and 60 for an image import. The brief sets no figure. Past the cap the proposal is refused with a narrower-request message, never silently truncated",
    "Upcoming reservation means the repo's own rule from floorPlanService.delete: status not in CANCELLED, NO_SHOW, COMPLETED and endTime later than now (this includes a seated, in-progress booking)",
    "Block rule: removing a table, moving it, or reducing its seats below the party size of an upcoming booking is blocked. Owner confirmed the seats rule on 2026-11-29 so that 'make the patio tables 2-tops' cannot strand a party of 4",
    "Owner decisions 2026-11-29: refuse the whole proposal while any row is blocked; tables only (no walls or sections); image import has its own $2 per day budget; configured model claude-haiku-5-5; image import flag stays off until the Owner records vendor terms in #10620",
    "Image import limits: 10 requests per user per hour, 90 s model timeout. No figure in the brief",
    "A single image import adds tables only, to the open plan; it never removes or moves existing tables (from ux.md)",
    "Chat floor plan edits need the editor open (page context focus floorPlan), as ux.md assumed",
  ]
---

# Architecture: Floor plan by chat and by photo

## Approach

Both inputs produce the same thing: a **floor plan proposal**, a typed list of add, update and remove rows that the server has already checked against upcoming reservations. Chat produces it through a new read-only agent tool; the image import produces it through a new agent route that reads the picture with the configured model (`claude-haiku-5-5`). The proposal travels to the editor page as an NDJSON event, is held in client state only, and is drawn as ghosts plus a Proposal panel. Nothing is saved until Apply, which is available only when no row is blocked and sends the checked rows to **one new reservations-service endpoint** that rechecks reservations inside a transaction and writes all rows or none. The same endpoint with `dryRun: true` is how the proposal is checked in the first place, so the booking rule lives in one place.

Alternative shape considered: reuse the existing chat confirm gate (`action_request` plus `actionConfirm`) and apply through per-table writes. It loses because the gate shows a title and label/value pairs, not a spatial diff; because it confirms one tool call as a whole, with no per-row accept; and because per-table writes are not atomic and each one re-implements the booking rule.

## Findings from the code (origin/main)

- **Floor plan tools exist, but only for reading and switching.** `services/agent/src/routes/gen-agent-floor-plan-tools.ts` has `list_floor_plans` and `activate_floor_plan` (confirm-gated). The agent prompt (`gen-agent-prompt.ts`) says "Editing a layout stays in the floor plan editor". No table add, update or remove tool exists. That prompt line is superseded for the editor page.
- **Typed-patch pattern (#9381).** `gen-onboarding-tools.ts` has one tool, `propose_onboarding_patch`, that writes nothing, shape-checks the model output against a Zod schema and returns it. `gen-runner.ts` turns the result into an `onboarding_patch` stream event. This feature copies that: a `floor_plan_proposal` event.
- **Cost plumbing.** `gen-route-factory.ts` owns auth, per-identity rate limit, the `trackGenSpend` daily ceiling preHandler (`enforceSpendCeiling`, 503 `gen-spend-ceiling-reached`), `logGenCost`, worst-case charge for failed or aborted runs and the keep-alive newline pulse (DO's gateway 504s on silent requests). It takes `messages: {role, content: string}[]`, so it cannot carry an image.
- **Provider config has one model per vendor.** `gen-stream.ts` `GEN_MODELS` is `anthropic: claude-haiku-5-5`, `google: gemini-3.1-flash-lite`, priced in `GEN_MODEL_PRICING` and read at module load into one `GEN_PRICING`. `logGenCost` hard-codes `modelId: GEN_MODEL_ID` and `genCostMicroUsd` uses `GEN_PRICING`. The configured `claude-haiku-5-5` is the default and measured production pick (#6948); the import reuses it and its rates, and the AI SDK call gains an image part. See "Model" below.
- **The editor draft holds positions only.** `floor-plan-draft-reducer.ts` tracks moves; the 1 s autosave sends bulk positions. Table add (`POST /tables`), delete (`DELETE /tables/:id`) and seat or name edits (`PATCH /tables/:id`) are immediate per-table API calls. **ux.md's assumption that Apply writes into the draft and autosave persists it does not hold.** Apply is a server write, then a refetch and a `synced` draft action.
- **The table delete route does not check upcoming reservations.** It deletes, and a foreign key fails if the table has any reservation at all (409). `floorPlanService.delete` has the upcoming rule (above) and archives rather than deletes when history exists. Table names are unique per venue (create returns 400 on a duplicate).
- **Chat context.** `chatPageContext.ts` already sends `focus {kind: "floorPlan", id}` for the editor; the agent body schema accepts it. `useRefreshingChatStream.ts` wraps the `ChatStreamFn` handed to `ChatPanel`, which is where a proposal event can be intercepted.
- **Body size.** No `bodyLimit` or multipart plugin is configured in the agent service, so Fastify's default (1 MB) applies and a 10 MB image is refused today.

## Components

### Proposal checker (reservations service, policy)

- Responsibility: given a floor plan id and a list of rows, decide per row `ok` or `blocked` (with the bookings), and with `dryRun: false` apply the ok rows atomically. Owns the "upcoming reservation" rule and the seats-below-party rule. Extracts the rule `floorPlanService.delete` already uses into one exported function so both call it.
- Collaborators: `floor-plan.ts` service, `table.ts`, Prisma transaction with venue context (ADR-026).

### Floor plan proposal tool (agent service, adapter)

- Responsibility: `propose_floor_plan_changes`, a read-only tool in `gen-agent-floor-plan-tools.ts`. Turns the model's name-based ops into id-based rows, places new tables on free grid cells, asks the checker with `dryRun: true`, returns the proposal. Not in `GEN_WRITE_TOOL_NAMES`: it writes nothing, so no confirm bar. Needs the focus plan id passed into `createAgentTools`; with no floor plan focus it returns a not-executed result that points to the editor.
- Collaborators: `gen-runner.ts` (new `floor_plan_proposal` event), the checker through `api-client`.

### Image import route (agent service)

- Responsibility: `POST /api/gen/floor-plan-import`. Accepts the raw image, validates it, makes one model call (configured provider and model, image part) that returns structured tables, maps them onto the canvas, checks the cap, runs the proposal checker, streams one result line. Reuses the factory's auth and identity limiter, and its spend-guard code by extracting `enforceSpendCeiling` into `services/gen-spend-guard.ts` (the factory imports it back). The import route applies its own daily budget (see Daily budget), not the shared ceiling. Does not use `createGenRoute` itself (messages-only, string content).
- Collaborators: `gen-provider.ts`, `gen-spend-ceiling.ts`, `logGenCost`, `api-client`.

### Image-to-canvas mapper (agent service, policy)

- Responsibility: pure function `mapImageTablesToCanvas(rows, plan {width, height, gridSize}, existingNames)`. No SDK or HTTP types. Unit-tested without a model.

### Proposal channel and store (hospitality app)

- Responsibility: `FloorPlanProposalProvider` in `DashboardLayout` (above both `ChatPanel` and the routed page). `tapProposals(stream, publish)` wraps the chat `ChatStreamFn`, removes `floor_plan_proposal` events from what `ChatPanel` sees and publishes them to the store. A new proposal replaces the open one. The import Dialog publishes into the same store.
- Collaborators: `useRefreshingChatStream.ts`, editor page.

### Proposal panel and canvas ghost layer (hospitality app, UI)

- Responsibility: Proposal panel (rows, checkboxes, Blocked list, Apply, Discard) on `FloorPlanEditorPage`; read-only `ghosts` layer in `FloorPlanCanvas` (SVG after tables, `pointer-events: none`, outline styles from ux.md). Apply sends checked rows, then invalidates the plan query and dispatches `synced`. A row whose table changed since the proposal (`updatedAt` differs) shows "Changed since proposed" and unchecks.
- Collaborators: store, `useFloorPlanDraft`, the apply endpoint hook.

## Data model

No schema change and no migration. Existing `Table`, `FloorPlan` (`layoutJson.width/height/gridSize`) and `Reservation` are used as they are. Spend uses the existing `gen_spend_windows` row.

A proposal is ephemeral, client-held data:

```ts
type ProposalRow =
  | { op: "add"; name: string; seats: number; shape: "rectangle" | "circle" | "square";
      x: number; y: number; width: number; height: number; sectionId?: string }
  | { op: "update"; tableId: string; baseUpdatedAt: string;
      seats?: number; name?: string; shape?: ...; x?: number; y?: number }
  | { op: "remove"; tableId: string; baseUpdatedAt: string };
type Blocked = { tableId: string; tableName: string; reason: "has_upcoming" | "seats_below_party";
                 bookings: { reservationId: string; guestName: string | null; date: string;
                             startTime: string; partySize: number }[] };
type Proposal = { proposalId: string; floorPlanId: string; source: "chat" | "image";
                  rows: ProposalRow[]; blocked: Blocked[] };
```

Access patterns: (1) at proposal time, read tables of one plan and upcoming bookings for the named tables; (2) at apply time, the same read plus the writes, in one transaction. Consistency: the apply recheck must be exact at the instant of write (a new booking between preview and Apply must be caught), so it runs under a `FOR UPDATE` lock on the plan row, as `floorPlanService.delete` does. The preview itself may be stale.

## Interfaces & contracts

### Apply endpoint

- `POST /api/v1/floor-plans/:id/proposal` (reservations service, `requireAuth`, `venueScoped`). Input: `{ rows: ProposalRow[] (max 60), dryRun?: boolean }`. Output 200: `{ applied: Table[] , blocked: Blocked[] }`; with `dryRun` nothing is written and `applied` is empty.
- Failure modes: 409 `blocked` with the `Blocked[]` list when the recheck finds a conflict and `dryRun` is false (nothing written; the client moves those rows to Blocked and asks again). 409 `stale` when a row's `baseUpdatedAt` no longer matches. 400 on a bad row, a duplicate venue table name or more than 60 rows. 404 plan not in the venue. One transaction, no partial writes. Retry after a timeout is safe: a repeat of the same adds fails on the name check, never duplicates.
- Remove semantics: hard delete when the table has no reservations or holds ever; otherwise detach it from the plan and deactivate it, as the plan archive path does, because the foreign key forbids deleting a table with history. Implement confirms the exact existing helper (`removeTableFromFloorPlan` plus `isActive=false`).

### Chat edit tool

- Input (from the model): `{ ops: [{ op: "add"|"update"|"remove", table?: string (name), seats?, name?, shape?, section?: string (name) }] }`, max 40. Output: the `Proposal`, or `{ executed: false, error }` for an unknown or ambiguous table name (the model asks one question), more than 40 ops, no floor plan open, or a checker failure.
- Model: the existing `GEN_MODEL_ID` (`claude-haiku-5-5` on Anthropic, `gemini-3.1-flash-lite` on Google), through `/api/gen/agent`. Cost, rate limit (30 per hour) and the daily ceiling are already enforced there. Cost log label unchanged (`gen-agent cost log`).
- New tables get coordinates from the server: first free grid cell scanning left to right, top to bottom, sized from `SHAPE_DEFAULTS`. The model never supplies x or y.

### Image import route

- Input: raw body, `Content-Type: image/png | image/jpeg | image/webp`; query `floorPlanId`. Route-level body parser and `bodyLimit` of 10 MB. Auth and venue access: the plan is read with the caller's own token through `api-client`, so a plan in another venue is a 404.
- Pre-model checks, no spend: content type allow-list, then magic-byte check of the first bytes (the header can lie), then size. Failures are RFC 7807 problems: 415 wrong type, 413 over 10 MB, 404 plan.
- Output: an NDJSON stream. A blank-line pulse every 10 s while the model runs (DO gateway), then exactly one result line:

| kind              | when                                                                    | HTTP                             | saved                   |
| ----------------- | ----------------------------------------------------------------------- | -------------------------------- | ----------------------- |
| `proposal`        | at least 1 table found                                                  | 200                              | nothing (proposal only) |
| `no_tables`       | model returned zero tables                                              | 200                              | nothing                 |
| `too_many_tables` | more than 60 rows                                                       | 200                              | nothing                 |
| `over_cap`        | cost would pass or passed the per-import cap, or output was truncated   | 200                              | nothing                 |
| `unreadable`      | model or network failure, or invalid structured output, or 90 s timeout | 200 line after the pulse started | nothing                 |

The import's own daily budget returns a 503 `gen-import-budget-reached` problem before any model call (`daily_limit` in the Dialog). Per-user limit: 10 per hour, 429. If the model fails before any byte has been flushed the client sees a 502 like the other gen routes; the Dialog maps both to `unreadable`.

- Cost: `logGenCost` with label `gen-floor-plan-import cost log`, uses the configured model, so `GEN_MODEL_ID` and `GEN_PRICING` apply unchanged and no `modelId` or pricing argument is added. Actual cost goes to the import's own spend window (see Daily budget), not the shared `trackGenSpend` row; a failed or aborted run is charged the worst case, as the factory does. Retrying costs again.
- Per-import cap ($0.10, from the PRD): enforced as a **bound before the call**, not only a check after. Output tokens are capped so that `inputBound x inputRate + maxOutputTokens x outputRate <= cap`, with `inputBound` the model's image-token ceiling plus the prompt. The rates are the configured model's existing rows in `GEN_MODEL_PRICING` (`gen-stream.ts`). A run that still reports more than the cap (or hits the output cap) returns `over_cap` and its rows are dropped.

### Image-to-canvas mapping

The model returns each table as a fraction of the image, not pixels: centre `cx, cy` and size `w, h` in 0..1, plus `shape`, `seats` (when a count is drawn or labelled, else null) and `label`. The mapper fits the image's aspect ratio inside the plan's `width x height` with uniform scale (contain, centred), converts, clamps inside the canvas, and snaps to `gridSize`. Table size is the model's relative size clamped to the min and max in `SHAPE_DEFAULTS`. Seats default from table size when the model gives none. Names use the label when it is unique across the venue (existing tables included), else the next free `T<n>`. The result is **approximate by design**: there is no real scale in a photo, so the manager corrects position and size by hand, and the UI already calls the proposal approximate. Rows that overlap are kept and left for the manager.

### Image handling and where the bytes go

PNG, JPEG, WebP, at most 10 MB. The bytes live in the request buffer in the agent process memory, are passed once to the model call as an image part, and go nowhere else: not to disk, not to the database, not to logs (the cost log carries token counts only), not to the Postgres spec cache (the import route does not use it), not to Sentry (request bodies are not attached; Implement confirms the agent's Sentry config drops the body). They are garbage collected when the request ends, on success, failure, abort and client disconnect alike. **Nothing is stored**, so "deleted after import" holds by construction and needs no deletion job. The one external hop is the model vendor, which receives the image to read it; its retention follows the vendor's API terms. The Owner will confirm Anthropic's retention and training terms for API inputs and record the answer in #10620; until then the import entry point and route sit behind a flag that stays off.

### Daily budget

Image import has its **own daily budget of $2 per UTC day**, read from a new env var in the import route (for example `GEN_IMPORT_DAILY_CEILING_USD`, default `2`), tracked in its own spend window, and separate from the shared `GEN_DAILY_CEILING_USD` ($0.50 per day by default, `gen-spend-ceiling.ts`), which is unchanged. The per-import cap stays $0.10. Imports therefore cannot shut off the onboarding chat or the assistant, and chat traffic cannot use up the import budget. Implement picks the spend-window key (a distinct scope on the existing `gen_spend_windows` helper if it supports one, else a small sibling) and tests it first.

## Stack & dependencies

- AI SDK (`ai`), `@ai-sdk/anthropic`, Zod, Fastify, Prisma, `api-client`: all existing. The import uses the AI SDK's structured-output call with a Zod schema; no new package.
- No image library. The model vendor downsizes the image; the mapper works from the model's fractions, so the agent never decodes pixels. Magic-byte sniffing is a few lines.
- Rialto `Dialog`, `FileUpload`, `Checkbox`, `Banner`, `Skeleton` for the UI (ux.md).

## Decisions & alternatives

- **One apply endpoint with `dryRun`** over per-table writes from the client or agent: atomic, one home for the booking rule, and the preview and the final check cannot disagree.
- **Proposal is client state, event-delivered** over a server-side stored proposal: no table, no expiry, no cleanup; the server holds nothing between preview and Apply. Cost: a reload loses the proposal, which is acceptable (the manager asks again).
- **A new store above the chat and the page, fed by a stream tap** over adding a custom-proposal prop to `ChatPanel`: avoids changing a published Rialto component for one app's feature.
- **Read-only tool, outside the confirm gate** over `action_request`: nothing is written at proposal time; the confirmation is the Apply click on the panel.
- **Server places new tables on a grid** over letting the model give coordinates: models place badly and the server already knows the free space.
- **Raw image body with a per-route 10 MB limit** over base64 in JSON (about 13.4 MB, forces a larger global limit) and over multipart (new dependency). The DO gateway's own request-size limit is not verified here; Implement checks it with a 10 MB upload on a deployed environment.
- **Per-import cap as a pre-call bound plus post-call check** over a post-call check alone: a check after the call cannot un-spend.
- **Stale proposal rows detected by `updatedAt`** over locking the plan during preview.
- **Refuse the whole proposal while any row is blocked** (Owner decision 2026-11-29). The panel disables Apply and shows guidance on each blocked row; nothing saves. The server stays all-or-nothing (409 `blocked` on a conflict), which now matches the client.
- One ADR came out of the Owner's live answers: ADR-044 (number provisional until merge), every user-facing refusal offers a path to fix it. The decisions above are otherwise cheap to reverse.

## Traceability

| PRD item                                                           | Where                                                                                       |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| Chat add, remove, edit tables and floor plan items                 | Chat edit tool; apply endpoint (tables). Walls and sections: out of scope (PRD)             |
| Preview, approve, reject leaves plan unchanged                     | Proposal store, panel, apply endpoint (writes only on Apply)                                |
| Accept or reject rows individually; only accepted tables saved     | Panel checkboxes; client sends checked rows only                                            |
| Image import, PNG/JPEG/WebP, 10 MB, rejected before any model call | Import route pre-model checks                                                               |
| Image not stored                                                   | "Image handling"                                                                            |
| Blocked remove or move with booking list                           | Proposal checker, `Blocked[]`                                                               |
| $0.10 per import, cost logged, own $2 daily budget                 | Import route cost section; Daily budget                                                     |
| Distinct error messages                                            | Result-kind table                                                                           |
| Rialto UI rules                                                    | Panel and Dialog (ux.md)                                                                    |
| 7 of 10 images kill test                                           | Spike before building out the route; mapper and model slot are small enough to run it first |

## Out of scope, decided by the Owner

- **Floor plan items other than tables.** Walls and sections are out of scope for this run, for both chat and image import (2026-11-29). Extending the row type later is additive.

## Model

The import reuses the configured provider and model, `claude-haiku-5-5` on Anthropic (default and measured production pick, #6948), with its existing rates in `gen-stream.ts`. Work: add image-part input to the call. The 10-image spike confirms the model reads images and meets the kill-test bar (7 of 10). If the spike fails, **stop and return to the Owner** before any switch to a pricier model; that is a decision gate, not an automatic escalation.

## Stop-and-surface

- **Vendor terms.** The Owner confirms Anthropic's retention and training terms for API inputs and records the answer in #10620 before image import is enabled. The feature flag stays off until then.

## ADRs

ADR-044 (provisional number, take the next free one at merge): every user-facing refusal offers a path to fix it.

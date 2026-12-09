---
stage: ux-design
run: feature:floor-plan-chat
date: 2026-11-29
assumptions:
  [
    "Unattended run: no live interview; every answer is taken from autorun-brief.md, idea.md and prd.md or is a default logged here",
    "The proposal review lives on the floor plan editor page (canvas ghosts plus a Proposal panel). The chat holds the conversation and a one-line summary only. Reason: the diff is spatial and the existing ChatPanel confirm bar shows only a title and label/value pairs",
    "Chat floor plan edits work only while a floor plan is open in the editor (page context focus kind floorPlan). From any other page the chat answers with a link to the editor instead of proposing edits",
    "Image import starts from an Import from image button in the editor toolbar, opening a Dialog with Rialto FileUpload. ChatPanel has no attachment control today, so attaching an image inside the chat is not designed",
    "Owner decision 2026-11-29: a proposal with any blocked row is refused whole. The blocked rows stay in a Blocked list with guidance, Apply is disabled and nothing saves until the blocks are cleared (see ADR-044, provisional number)",
    "Image proposals only add tables; they never remove or move tables already on the plan",
    "Image proposal rows start checked; chat proposal rows start checked too. The manager unchecks what they do not want. Apply saves only checked rows and is available only when no row is blocked",
    "Apply is a server write to the proposal endpoint, then a refetch and a synced draft action. The editor draft holds table positions only, so autosave does not persist an Apply",
    "No undo after Apply is designed; the existing editor has no undo, and Discard before Apply is the safety net",
    "Booking-list scope: upcoming means future-dated reservations on that table, as the reservations service defines it (Architect confirms)",
    "Independent review not run: see Review",
  ]
---

# UX: Floor plan by chat and by photo

## Scenario walkthroughs

### 1. Photo to bookable plan (the demo and the kill test)

- Actor and goal: venue owner, new venue, empty plan; wants a bookable plan in under 5 minutes with at most 20 percent of tables fixed by hand.
- Steps: open the floor plan in the editor (empty state shows Import from image) -> Import from image -> pick a PNG in the Dialog -> Read plan -> wait on the Reading state -> the Proposal panel opens with 14 added tables and ghosts on the canvas -> uncheck 2 rows that are not tables (a plant, a door) -> click a row, the ghost highlights; fix one seat count by editing the row's seats -> Apply 12 tables -> the server saves them, the plan refetches and the tables become real.
- Result: completes.

### 2. Chat edit with preview ("make the patio tables 2-tops")

- Actor and goal: venue manager; change seats on every table in the Patio section.
- Steps: with the plan open, open chat -> type the request -> the chat replies "6 changes proposed" and the Proposal panel shows 6 Changed rows (Seats 4 -> 2) with ghosts -> Apply 6 changes.
- Result: completes.

### 3. Removing a table with upcoming reservations

- Actor and goal: manager; "remove table T7" while T7 has 3 upcoming bookings.
- Steps: type the request -> the Proposal panel shows T7 in the Blocked list: "T7 not removed: 3 upcoming reservations" with guest, date, time, party size and an Open reservation link (new tab) per booking, and the guidance "Move or cancel these bookings, or ask chat to leave this table alone." Apply is disabled -> manager moves the bookings by hand elsewhere, or tells chat to leave T7, then asks again.
- Result: completes. Reassigning from the panel is out of scope (PRD).

### 4. Mixed proposal: one blockable change among ordinary ones

- Actor and goal: manager; "remove T7 and add two 2-tops by the window".
- Steps: Proposal shows 2 Added rows, T7 in Blocked, Apply disabled with the line "Fix the blocked table to apply" -> manager asks chat "leave T7 alone" -> the new proposal has 2 Added rows and no blocked row -> Apply 2 changes.
- Result: completes. Nothing is applied while any row is blocked (Owner decision 2026-11-29).

### 5. Import stops: cap, ceiling, bad file, unreadable

- Actor and goal: manager; understand what to do next.
- Steps: pick a 14 MB file or a PDF -> FileUpload shows the reason inline and Read plan stays disabled. Pick a valid file that exceeds the $0.10 cap -> the Dialog shows the Over-cap message, nothing saved. Daily ceiling reached -> the Dialog shows the Daily limit message. Image with no tables -> the No tables found message.
- Result: completes; every end state names a next action.

### 6. Keyboard-only and phone

- Actor and goal: manager on a phone or using a keyboard; review and apply a 14-row proposal.
- Steps: Tab into the Proposal panel -> each row is a checkbox in tab order; focusing a row highlights its ghost -> Tab to Apply -> Enter -> focus moves to the first applied table, live region says "12 changes applied". On a phone the panel is a bottom sheet; tapping a row highlights its ghost behind the sheet.
- Result: completes.

### 7. A proposal goes stale

- Actor and goal: manager edits table T3 by hand while a proposal that changes T3 is open.
- Steps: edit T3 -> the T3 row in the panel shows "Changed since proposed" and is unchecked -> manager re-checks or Discards.
- Result: completes.

## Code facts

- Floor plan editor — `apps/hospitality/src/pages/FloorPlanEditorPage.tsx`: tables edit in a local draft and autosave 1 s after a change (skipped while a save failure stands); a save failure shows `ErrorRetryBanner`; header shows Save changes / Saved; selection is `selectedTableId`; a `useBlocker` guards navigation with unsaved edits. There is no undo.
- Canvas — `apps/hospitality/src/components/floor-plan/FloorPlanCanvas.tsx`: owns table nudge and delete when focused; no ghost or proposal layer exists today.
- Chat host — `apps/hospitality/src/components/DashboardLayout.tsx`: one `ChatPanel` in a drawer, opened from the nav, mounted once; `apps/hospitality/src/pages/ChatPage.tsx` is the standalone route.
- Page context — `apps/hospitality/src/constants/chatPageContext.ts`: `floor-plans/:id` already yields focus `{ kind: "floorPlan", id }`. The chat therefore knows which plan is open.
- ChatPanel — `packages/rialto/src/components/ChatPanel/ChatPanel.tsx`: props have no attachment control. A pending write shows a confirm bar (`role="alert"`) with a title and label/value details, confirm and cancel. `registry` renders generated elements in messages.
- Chat-first onboarding — `apps/hospitality/src/components/venue-onboarding/OnboardingChat.tsx` and `onboarding-chat-patch-floor-plan.ts`: typed patches apply to a local draft with nothing written until the wizard saves; a chat turn cannot ask a question; the form shows a "Filled from chat" mark and a Review action; a cost ceiling or failed stream steps the chat aside and the form carries on.
- Upload — `packages/rialto/src/components/FileUpload/FileUpload.tsx`: `accept` and `maxSize` are validated client-side with localized inline reasons; `error`, `hint`, `disabled` supported.
- Other Rialto parts to reuse: `Dialog`, `Checkbox`, `Banner`, `Alert`, `Skeleton`, `Toast`, `Button`, `Badge`, `Text`.

## Flows

### Primary flow: photo import

1. Manager opens a floor plan. With zero tables the canvas shows an empty state with Import from image and Add table.
2. Import from image opens the Import Dialog. Manager picks a file (drop or browse).
3. Read plan sends it. The Dialog shows Reading (cancellable).
4. On success the Dialog closes and the Proposal panel opens with Added rows and ghosts on the canvas.
5. Manager unchecks, edits seats or name in a row, or clicks a row to see it on the canvas.
6. Apply N tables is a server write of the checked rows to the proposal endpoint, then a refetch and a `synced` draft action. The editor draft holds table positions only; adding, deleting and seat edits are immediate per-table API calls. Discard closes the proposal and changes nothing.

### Secondary flow: chat edit

1. With the plan open, manager opens the chat and describes a change.
2. Chat shows a short reply with the proposal count; the Proposal panel opens (Added, Removed, Changed, Blocked groups).
3. Steps 5-6 above. A follow-up message ("also make T9 a booth") replaces the open proposal with a new one and says so in the reply; it never stacks.

### Off-editor flow

From any other page, a floor plan edit request gets a reply with a link, Open floor plan editor. No proposal is made.

## Screens

### Proposal panel (editor page)

```
Desktop: right-hand panel beside the canvas      Phone: bottom sheet, ~60% height, canvas visible above
+-- Proposed changes ----------------- [x Discard]
| 12 added  1 removed  3 changed
| [Select all]
| [x] + T21  Window   4 seats  Round
| [x] + T22  Window   2 seats  Square
| [ ] + T23  (plant?) 2 seats
| [x] ~ P1   Seats 4 -> 2
| [x] - B4   Remove
| Blocked (1)
|  ! T7 not removed: 3 upcoming reservations
|    Ana Ruiz  Sat 7:30 pm  party of 4  Open reservation
|    ...
|    Move or cancel these bookings, or ask chat to leave T7 alone.
| [ Apply 14 changes ]  (disabled while Blocked is not empty)  [ Discard ]
+---------------------------------------------------
Canvas: added = dashed outline in accent; removed = struck through; changed = outline plus before/after label; blocked = warning mark.
```

- Purpose: review each proposed change, keep what is right, apply.
- Blocked rows: while any row is blocked the whole proposal is refused. Apply is disabled and says why; nothing saves. Every blocked row shows guidance on how to fix it, per [ADR-044](../../adr/ADR-044-every-user-facing-refusal-offers-a-path-to-fix-it.md) (number provisional until merge): for `has_upcoming`, move or cancel the listed bookings, or ask chat to leave that table alone; for `seats_below_party`, keep the seats at or above the party size, or move the booking first. The Open reservation link is the control where one exists.
- Empty state: no proposal means the panel is not shown. If the chat returns zero changes, the chat says "Nothing to change" and no panel opens.
- Loading state: chat shows its normal streaming state; the panel shows Skeleton rows once the count is known.
- Error state: a proposal that fails to apply (save fails) keeps the panel open and shows `ErrorRetryBanner`'s message with Retry; the draft is unchanged. A conflict found at apply time (a new booking on a table to be removed) moves that row to Blocked, disables Apply and shows the same guidance; nothing is applied.
- Keyboard: rows are Checkbox controls in tab order; focusing a row highlights its ghost; Apply and Discard are reachable by Tab; Esc returns focus to the chat and does not discard. After Apply, focus moves to the first applied table and a polite live region reads the count. Row labels include the verb ("Add T21", "Remove B4").
- Mobile: bottom sheet, 44 px rows and buttons, Apply pinned at the bottom; tapping a row highlights the ghost and keeps the sheet open.
- Over-cap state (rows): a proposal larger than the plan can hold is not designed here; see Dependencies.

### Import dialog

```
+-- Import from image ---------------------+
| Drop a floor plan image here or browse   |
| PNG, JPEG or WebP, up to 10 MB.           |
| We delete the image when the import ends.|
| [file chip: plan.png  4.2 MB  x]          |
| error line (inline)                       |
| [ Read plan ]   [ Cancel ]                |
+------------------------------------------+
```

- Purpose: choose one valid image and start the read.
- Empty state: drop zone with the limits as the hint.
- Loading state: the zone is replaced by "Reading your floor plan..." with a Cancel button; Esc cancels; the image is discarded on cancel.
- Error states (inline, plain words, each with a next step):
  - Wrong type or over 10 MB: FileUpload's own reason; Read plan stays disabled.
  - Over the per-import cap: "This image was too large to read within the limit. Nothing was saved. Try a cropped or smaller image."
  - Daily AI limit reached: "The AI limit for today is used up. Add tables by hand, or try again tomorrow."
  - No tables found: "No tables found in this image. Try a clearer or closer picture."
  - Network or model failure: "Could not read the image. Try again." with Retry; nothing saved.
- Mobile: full-width Dialog; Browse opens the photo picker.

### Editor empty state

Zero tables: a card with "Start from a photo" (Import from image, primary) and "Add table". No gradients or icon grid (ui-quality tells).

### Chat reply and blocked reply

- Success: "6 changes proposed. Review them beside the plan." Link-free; the panel is the review.
- Blocked: "I can't remove T7: it has 3 upcoming reservations. Move or cancel them (listed in the panel), or tell me to leave T7 alone." No offer to reassign.
- Ceiling or stream failure on chat edits: the chat says editing by chat is unavailable and the editor works as before (same stepping-aside rule as onboarding).

## Conventions to match

- Rialto only: `Dialog`, `FileUpload`, `Checkbox`, `Button`, `Banner`, `Skeleton`, `ErrorRetryBanner` (existing app component). Tokens only, display font for headings, no gradients or card grids (`.claude/rules/ui-quality.md`).
- A typed proposal held in client state, nothing written until Apply, as chat-first onboarding writes nothing until its wizard saves.
- Strings in i18n files, not inline; 44 px touch targets; every control labelled; reduced motion through `useMotionPreset()`; ghost appearance is not an animation.
- No `docs/ux-patterns.md` in this repo; suggestion to run `ux-patterns` noted, not a gate.

## Dependencies surfaced for Architect

- The chat needs floor plan edit tools and a proposal channel back to the editor page. `ChatPanel` has no hook for a custom proposal, so the editor page must receive the proposal outside the confirm bar.
- ChatPanel has no attachment control; the image path uses the Dialog and its own request.
- The editor has no undo and no proposal or ghost layer; the canvas needs read-only ghost rendering.
- Apply-time reservation recheck must run server-side, and the blocked booking list needs guest, date, time and party size per booking.
- Map an image with no scale to the canvas (already an open PRD question); the UX assumes the result fits the canvas and is "approximate".
- A cap on rows per proposal (so the panel and canvas stay usable) and what happens past it.
- Cost logging and the per-import cap return distinct error kinds (too large to read, daily ceiling, no tables, failure) so the Dialog can show the messages above.

## Deliberately not designed

- Attaching an image inside the chat.
- Undo after Apply.
- Reassigning bookings from the Blocked list.
- PDF, video, scan, layout suggestions (PRD out of scope).
- Per-table confidence indicators from the model.
- Visual polish of ghosts beyond the outline rules above.

## Review

- Review: inline, not independent. The pass was a cold re-read against the seven walkthroughs and the code facts, using only controls defined above. All seven finish.
- Finding: walkthrough 4 first assumed partial apply. The Owner decided on 2026-11-29 to refuse the whole proposal while any row is blocked; walkthroughs 3 and 4 now follow that.
- Finding: PRD story 7 error messages are covered in the Import dialog; chat-edit failures are covered in the Chat reply section.
- Every PRD user story is reachable: 1 and 2 by the chat flow, 3 by row checkboxes, 4 and 6 by the photo flow, 5 by the Blocked list, 7 by Import dialog errors.

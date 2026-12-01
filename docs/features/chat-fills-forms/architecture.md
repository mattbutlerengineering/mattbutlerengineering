---
stage: architect
run: feature:chat-fills-forms
date: 2026-11-30
assumptions:
  - "Autorun: every interview answer came from autorun-brief.md, idea.md, prd.md and ux.md; the skill offers no named-option defaults, so the design choices below are mine, taken from the code and logged here for review."
  - "New sibling route POST /api/gen/form-fill, not an extension of /api/gen/onboarding: onboarding is unscoped (no venueId) and its cost ceiling is per user per 24 h in process memory (gen-onboarding.ts, gen-onboarding-ceiling.ts); form fill is venue-scoped and needs read tools."
  - "Cheap default model from gen-provider.ts, same as the onboarding kill test; no model change in this run."
  - "Per-identity rate limit 60/hour on the new route (onboarding uses 40/hour). Provisional; tune from the first work item's cost lines."
  - "No per-user dollar ceiling (brief Decided 3, PRD out of scope). The aggregate daily ceiling in gen-route-factory.ts (enforceSpendCeiling) stays the only limit. The per-filled-form dollar figure is an open input, set by work item 1's cost lines, which now run on prod after Milestone 1."
  - "Filled marks persist until the field is edited by hand, refilled, or the form closes. Onboarding auto-clears marks after 12 s (FILLED_MARK_MS in useOnboardingChatState.ts); a host reviewing mid-service should not lose the marks to a timer. ux.md is silent on a timeout."
  - "Chat transcript lives in component state and is gone when the form closes (ux.md: no history across closes)."
  - "Escape inside the chat input is stopped with a React onKeyDown stopPropagation; useEscapeKey listens on document (packages/rialto/src/hooks/useEscapeKey.ts line 55), so a handler on the React root stops it before it arrives."
  - "The chat is stricter than hand entry on the new-reservation time: it fills only a time that is an open slot (see Decision 6). Staff can still type any time by hand."
---

# Architecture: Chat that fills the reservation-side staff forms

## Approach

Generalise the onboarding chat into a per-form adapter. The client keeps the shape onboarding proved: rialto `ChatPanel` over a transformed NDJSON stream (`onboarding-chat-stream.ts`) that turns a patch line into form effects, after the form's own validators accept it (`onboarding-chat-patch.ts`). The server gets one new venue-scoped route built with `createGenRoute` (`services/agent/src/routes/gen-route-factory.ts`) that carries three tools: two read-only lookups (guests, open slots) and one `propose_form_patch` that writes nothing. A patch is a flat map of string field values per form. Each of the four forms registers one adapter that reads its draft as flat strings, validates a patch against that form's real rules, and commits an accepted patch through the form's own setters. The chat never saves; each form's save button stays the only write (PRD, brief Decided 4).

Alternative shape rejected: lift the form state of all four forms into one shared store the chat writes to. It would touch three state styles (react-hook-form, `useState`, `useFormState` plus a reducer) in every form for one feature. The adapter leaves each form's state where it is and puts the seam at "read flat draft, commit flat patch".

## Components

### Form chat adapter (`FormChatAdapter`, one per form)

- Responsibility: for one form, `draftOf()` returns the form's current values as flat strings, `validate(patch)` returns `applied | rejected | malformed` using that form's own rules, and `commit(patch)` writes an accepted patch into the form's state. Pure policy except `commit`, which is the form's own setter calls.
- Collaborators: the form component that owns it (policy: the form owns the adapter, not the reverse), the shared patch gate.
- Files, one per form beside the form: `apps/hospitality/src/components/reservations/new-reservation-chat-adapter.ts`, `timeline/walk-in-chat-adapter.ts`, `timeline/edit-reservation-chat-adapter.ts`, `crm/guest-drawer-chat-adapter.ts`. Pattern source: `onboarding-chat-patch.ts` (`applyOnboardingPatch`, `onboardingDraftOf`, `withApplied`).
- Two adapters per seam is real: four production adapters plus a test double in the shared gate's tests.

### Patch gate (shared, `form-chat/apply-form-patch.ts`)

- Responsibility: shape-check an untrusted patch (known form id, only that form's field names, string values), call the adapter's `validate`, and return `applied | rejected | malformed`. Same three-way result as `applyOnboardingPatch` in `onboarding-chat-patch.ts`.
- Collaborators: adapter, chat stream.

### Form chat stream (shared, `form-chat/form-chat-stream.ts`)

- Responsibility: wrap `streamNDJSON` as `createOnboardingChatStream` does (`onboarding-chat-stream.ts`): trim history to the server limits (6 messages, 600 chars), apply `form_patch` lines through the gate against the form's latest draft, merge each applied patch into a working copy so a second patch builds on the first, turn a rejection into chat text, and step aside on a ceiling line or stream failure.
- Collaborators: patch gate, `ChatPanel`.
- Extraction rule: the history trim, `isRecord`, abort test and fallback handling move out of the onboarding file into this shared module and onboarding imports them back. The onboarding stream keeps its behaviour; its existing tests pin that (`onboarding-chat-stream.test.ts`). This is the brief's Decided 1 ("extracts the shared parts itself"); it is the only edit to onboarding code.

### Filled-field mark (shared `FilledField`)

- Responsibility: the visual mark and its focus target. Move `FilledField.tsx` and `FilledField.module.css` from `venue-onboarding/` to a shared folder and re-export from the old path so onboarding call sites do not change. The i18n keys `onboarding.chat.filledTag` and `onboarding.chat.filledGroup` are reused as they are (en-US catalog lines 15-19); new strings go under `formChat.*`.
- Collaborators: each form's fields.

### Filled-marks hook (`useFilledMarks`)

- Responsibility: given the adapter's `draftOf()` snapshot on every render, keep the set of fields marked as filled. A field is marked when a commit changed it (diff of the draft before and after the commit, as `changedFields` does in `onboarding-chat-stream.ts`); it is unmarked when its value later differs from the value the chat set (a hand edit), with no per-input handler. This keeps the hook independent of the three state styles. Drives the summary line and the Review action (`focusFirstFilledField` in `useOnboardingChatState.ts`, reused).
- Collaborators: adapter, `FilledField`.

### Form chat panel (`FormChatPanel`)

- Responsibility: the chat region: heading, bounded `ChatPanel` (22rem, 60dvh, as `OnboardingChat.module.css`), summary line with Review, step-aside note. Props: adapter, `venueId`, `onFallback`. Builds `requestContext` as `OnboardingChat.tsx` does (`useMemo`, with a `useLatest` getter so the long-lived stream reads current values).
- Collaborators: stream, marks hook, `useAuth().accessToken`.

### Fill-with-chat toggle and layout

- Responsibility: header button (on state), focus to the chat input on open and back to the button on close, Escape inside the chat input closes the chat only, two-column layout on desktop and chat above form on phone.
- Collaborators: each form's header and CSS module (`NewReservationDialog.module.css`, `WalkInDialog.module.css`, `EditReservationDrawer.module.css`, a new `GuestDrawer.module.css` or inline tokens as that drawer does today).

### Form-fill route (`services/agent/src/routes/gen-form-fill.ts`, tools in `gen-form-fill-tools.ts`)

- Responsibility: authenticated, venue-scoped model turn for one form. Owns the prompt, the three tools, the request schema, the rate limit and the cost log line.
- Collaborators: `createGenRoute`, `createApiClient` with the caller's bearer token (the `gen-agent.ts` `getTools` pattern, lines 130-145), `gen-runner.ts`.

## Data model

No new stored entity and no migration. Everything is request-scoped.

**Form patch (wire).** `{ form: "newReservation" | "walkIn" | "editReservation" | "guest", data: Record<string,string> }`. Fields per form, all strings as in onboarding's `STEP_FIELDS` (`gen-onboarding-tools.ts`):

| form            | fields                                                                                                                                                               |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| newReservation  | `guestId`, `guestName`, `guestEmail`, `guestPhone`, `partySize`, `date` (YYYY-MM-DD service day), `startTime` (HH:mm), `tableId`, `occasion`, `seatingPreference`    |
| walkIn          | `guestId`, `guestName`, `partySize`, `tableId`, `occasion`, `seatingPreference`                                                                                      |
| editReservation | `startTime`, `endTime`, `partySize`, `tableId`, `notes`, `occasion`, `seatingPreference`                                                                             |
| guest           | `name`, `email`, `phone`, `notes`, `tags` (comma list), `dietaryRestrictions` (comma list from the eight options in `GuestDrawer.tsx` `DIETARY_RESTRICTION_OPTIONS`) |

**Request draft.** `draft: Record<string,string>` of the form's current values (hand edits included), capped at 20 keys of 64/200 chars like `GenOnboardingBodySchema`; `tables: {id,name,capacity}[]` (max 100) so the model can pick a table without a lookup call; `date` and `timeZone` for "Friday"; `venueId`, `locale`, `form`, `messages` (max 6, 600 chars).

Access patterns and consistency: read the form's draft now (instant, client state), look up guests by name and slots by date and party (each a GET, must reflect the moment of the turn), write nothing. No cross-request state on the server.

Invariants and owners: field validity belongs to the form's own validator (client adapter). Guest identity belongs to the API's guest search; the server tool set refuses a `guestId` that no `search_guests` call returned in the same request (below).

## Interfaces & contracts

### POST /api/gen/form-fill

- Input: the body above; `Authorization: Bearer` (`requireAuth` in the factory). `venueId` required.
- Output: NDJSON lines. `text` lines as today. `form_patch` line `{type:"form_patch", patch:{form,data}}` emitted when `propose_form_patch` returns `ok:true`. Replaces the single hard-wired `onboarding_patch` case in `gen-runner.ts` (lines 235-238): that case is generalised to a small map of patch-tool name to event type, so both routes use it. This is an edit to a shared file and needs its own test next to `gen-runner.test.ts`.
- Failure modes: 401 signed out (button is never shown, PRD criterion 9); 429 per-identity limit (`Retry-After`); 503 when daily spend ceiling reached or spend unreadable (factory fails closed); 502 on upstream model failure with client-safe copy. All reach the client as a stream error, which steps the chat aside with the reason (UX Failure states). Timeouts: no new timeout; the factory's `clientGone` abort stops the run and charges the worst case (`chargeIfUnreported("aborted")`, gen-route-factory.ts lines 377-394). Retry is safe: all three tools are read-only or no-write.

### Tool `search_guests` (read-only)

- Input: `{ name: string }`. Output: up to 5 matches `{ id, name, visitCount }`, no email or phone (the `shown()` rule in `gen-agent-guest-tools.ts`). Calls `api.guests.search({ venueId, query })` with the caller's token; the API enforces venue membership, so the route does not invent its own check.
- Failure: API error returns a short "couldn't look that up" tool result; the prompt tells the model to ask the user rather than guess.
- Side effect on the request: records returned ids in a per-request set.

### Tool `list_open_slots` (read-only)

- Input: `{ date, partySize }`. Output: the available times as `HH:mm` list. Calls `api.availability.getTimeSlots({ venueId, date, partySize })`, the same endpoint `useOpenTimes` uses (`hooks/useOpenTimes.ts`). Per-request memo of the returned times keyed by date and party.

### Tool `propose_form_patch` (no write)

- Input: `{ form, data }`. Output: `{ok:true, patch}` or `{ok:false, error}`, same as `proposeOnboardingPatch` (`gen-onboarding-tools.ts`). Zod per-form schemas, `.partial().strict()`; at most one call per turn.
- Server-side refusals that make the model correct itself in the same turn: a `guestId` not returned by `search_guests` this request; a `search_guests` result with two or more matches and a patch containing any guest field; a `startTime` on the new-reservation form that is not in the memoised `list_open_slots` result for the patched date and party, or when no slots call was made.
- These are not the authority. The client re-validates (below).

### `FormChatAdapter` contract (client)

- `form`: the id. `draftOf(): Record<string,string>`. `validate(patch, ctx): Promise<Result>` where `Result` is `applied(data) | rejected(errors by field) | malformed`; async because two checks call the API. `commit(data): void`: writes in a fixed order, party size first (through the form's `handlePartySizeChange`, which recomputes the table), then table and the rest, so an explicit table patch beats the automatic one. Marks are computed from the draft diff across `commit`, so a table the form re-picked after a party change is marked too.
- Failure: `validate` throwing is treated as `rejected` with a generic "could not check that" line; nothing is applied.

### Per-form binding of the three state styles

- New reservation (`NewReservationDialog.tsx`): `guestName`, `guestEmail`, `guestPhone`, `date`, `startTime` through react-hook-form `setValue(name, value, { shouldDirty: true })`; `partySize`, `tableId`, `occasion`, `seatingPreference` through the existing `useState` setters (`handlePartySizeChange` for party). A `guestId` patch is resolved by `api.guests.get` and then passed to the dialog's existing `handlePick(guest)` so prefill and the `link` snapshot behave as a manual pick (lines 140-150). A failed lookup is `rejected`.
- Walk-in (`WalkInDialog.tsx`): same pattern, `handlePick`, `handlePartySizeChange`, `setTableId`, `setValue("guestName")`.
- Edit reservation (`EditReservationDrawer.tsx`): `startTime`, `endTime`, `partySize`, `notes` through `setValue`; table, occasion, seating through `useState`. The end-after-start rule and party-size integer rule currently live inline in the `register` options (lines 162-170 and 180-). Lift both into exported pure functions beside the drawer and call them from both places; behaviour unchanged. The adapter validates against the merged draft (patched values over current), so "end it at 6 pm" with start 19:00 is rejected with the form's own `timeline.edit.endAfterStart` message.
- Guest drawer (`GuestDrawer.tsx`): `name`, `email`, `phone`, `notes` through `setField` from `useFormState`; `tags` and `dietaryRestrictions` through the reducer's `set_extras`. `createGuestFormSchema` (lines 22-37) is exported and used by `validate`; dietary values must be in `DIETARY_RESTRICTION_OPTIONS`. `isEditing` is set to true when the chat opens (brief Decided 5; the reducer's `set_editing`). Cancel edit already runs `reset` and `resetForm` (lines 189-215); the adapter's marks clear because the draft returns to its original values (marks hook compares against the value the chat set).

### Responses to each UX "Dependencies surfaced for Architect" item

1. Mixed state styles (react-hook-form, `useState`): resolved by the adapter's `commit`, which each form implements with its own setters; no state is moved.
2. `NewReservationDialog` fixed width and the drawers: CSS change in the three module files; `NewReservationDialog.module.css` `.dialog` gets a wider width and a two-column grid when the chat is on (single column when off, so today's dialog is unchanged); the two rialto `Drawer`s switch from `size="default"` to the wider size only while the chat is on. Phone: chat above the form, 22rem cap.
3. Filled mark: shared by moving `FilledField` (component list above); the old import path re-exports.
4. Hand edits reach the chat: `draftOf()` is sent as `draft` in `requestContext` on every turn, and the server prompt prints it (onboarding does the same: `onboardingSystemPrompt` filters the draft to known fields). The story-7 test: type 7 in Party, send "make it 8 pm", assert the request body `draft.partySize === "7"` and the reply's patch carries no `partySize`.
5. No opening-hours validator on new reservation: Decision 6.
6. Guest drawer's third state style: covered in the binding above (`setField` plus reducer).
7. Global Escape: the chat input's `onKeyDown` handles Escape by closing the chat, returning focus to the toggle button, and calling `stopPropagation`; the form's `useEscapeKey` (document listener) never sees it. A second Escape closes the form. Walk-in's `dismiss` and the drawers need no change.

## Stack & dependencies

- Existing only: Fastify + `createGenRoute`, Vercel AI SDK `tool()`, zod, `@mbe/api-client` (`guests.search`, `guests.get`, `availability.getTimeSlots`), rialto `ChatPanel`, `streamNDJSON`, react-hook-form, react-i18next. No new dependency.
- i18n: new keys under `formChat.*` in en-US, es-MX and fr-CA catalogs (`pnpm check:i18n-catalogs`); en-GB only where wording differs.
- Cost logging: `costLogLabel: "gen-form-fill cost log"` (distinct label so cost per filled form can be queried, as onboarding does) plus an `onRunCost` info line carrying the form id.

## Decisions & alternatives

1. **New route `/api/gen/form-fill`** over extending `/api/gen/onboarding` — onboarding takes no venue and keys its ceiling per user in memory; adding venue tools there would mix two trust models. Both share the factory.
2. **Adapter per form with a flat-string patch** over a shared form store or a React context every form writes into — keeps each form's state untouched; one flat shape is what the wire, the validator and the diff already use in onboarding.
3. **Server-side read tools (`search_guests`, `list_open_slots`) in the same turn** over the client sending a large guest and slot list as context — guests are a search, not a list; the model must not match from a guessed name. Table list is small and the client already holds it, so it rides in the request.
4. **Server enforces ambiguity and slot rules inside `propose_form_patch`, client re-validates** over trusting the prompt alone — the prompt asks, the code refuses; the client gate is still the authority, as in onboarding (`applyOnboardingPatch`).
5. **Guest id resolved through `api.guests.get` then the form's own `handlePick`** over a separate prefill path — reuses the dialog's contact-field snapshot and Clear behaviour (`guest-prefill.js`).
6. **Opening-hours (brief Decided 6): check open slots; add no validator to the form.** The chat's patch gate calls `api.availability.getTimeSlots` for the patched date and party and rejects a `startTime` that is not an open slot; the server tool refuses the same case first. Over adding an hours validator to `NewReservationDialog`: that would change hand entry for every host (a behaviour change to a live form, outside this feature) and the form already shows open times as suggestions only. Accepted behaviour changes, from running both rules over the inputs where they differ: (a) a time in an open slot passes both; (b) a time the venue is open but fully booked for that party is open-slot-rejected in chat, while hand entry still accepts it and the staff booking check (`useStaffBookingCheck`, hard/soft verdict) decides — the chat is stricter; (c) a time that is closed (3 am) is rejected in chat and accepted by hand entry into the staff check, as today; (d) when the slot lookup fails, chat fills no time and says it could not check open times (fail closed). Proposed PRD wording (not edited here): replace criterion 4, "Every patch passes the form's existing validator before it lands", with "Every patch passes the form's existing validators before it lands; on the new-reservation form, which has no opening-hours validator, a time patch must also match an open slot for the patched date and party size. A rejected patch is shown and not applied (test per form)." The UX scenario 5 line "chat checks the open slots instead" already matches this.
7. **Marks persist until hand edit or close** over onboarding's 12 s timeout — review happens during service.
8. **Dollar ceiling per filled form: not set; open input.** Brief Decided 3. This run's cost log lines (work item 1, with the onboarding kill test #9381) supply the measured cost per turn. A tool-using turn runs more steps than onboarding (`maxSteps: 2` in `gen-onboarding.ts`); set `maxSteps: 4` here (search, slots, propose, confirm) and expect a higher per-turn cost than onboarding's few-thousand-token turn. No per-user cap is added until that number exists.
9. **Gate (brief Decided 2, superseded 2026-11-30 by the Owner's "Build everything and test on prod"):** the gate no longer blocks code. #9381's live result still lands in `docs/features/chat-first-hospitality/kill-test.md` (the table is "pending" today), but it runs on prod after Milestone 1 deploys, and it is work item 1 of the breakdown. If the decision is stop, the chat toggle is removed from prod.

## Requirement trace

| PRD requirement                                       | Where                                                                                                                        |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Demo fills party, date, time, guest, table with marks | adapter `commit`, `FilledField`, marks hook, route tools                                                                     |
| 8 of 10 fixtures per form                             | per-form fixture file beside `gen-onboarding-kill-test.fixture.ts` style; adapter `validate` pinned by unit tests            |
| Ambiguous guest asks, fills no guest field            | `search_guests` + `propose_form_patch` refusal + prompt rule; seeded two-Garcia test                                         |
| Every patch validated; rejected shown, not applied    | patch gate plus adapter `validate`; wording change in Decision 6                                                             |
| Chat never writes                                     | `propose_form_patch` has no write; read tools use GET endpoints only; test asserts no non-GET request from a turn            |
| Hand edit visible next turn                           | `draftOf()` in `requestContext`                                                                                              |
| Cost through `logGenCost`                             | factory's `logGenCost` plus `gen-form-fill cost log` label                                                                   |
| Phone and desktop layouts                             | layout component and CSS; e2e or visual test at both widths                                                                  |
| Signed-in staff only                                  | `requireAuth` in the factory, bearer forwarded so the API checks venue membership; button hidden when signed out or no venue |

## ADRs

None — no decision met the ADR bar. The route, adapter and tool choices are reversible, local to this feature and follow the onboarding precedent.

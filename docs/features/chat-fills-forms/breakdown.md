---
stage: decompose
run: feature:chat-fills-forms
date: 2026-11-30
assumptions:
  - "Autorun: the cut was not reviewed live. Milestone boundaries are the recommended ones, taken as drafted from architecture.md."
  - "No tracker mirror (brief): no issues filed, no `(tracker: ...)` references. Tracking issue #10754 is cited here only as context."
  - "Owner override 2026-11-30: the gate no longer blocks. The Owner said to build everything and test on prod, so the gate item runs on prod after Milestone 1 deploys and its decision is go or turn the chat off (see Notes). This replaces brief Decided 2."
  - "Acceptance criteria for the new-reservation time patch use the architect's proposed PRD criterion 4 wording (Decision 6). prd.md is not edited here; see Notes."
  - "Each item that adds strings adds them to en-US, es-MX and fr-CA in the same item so `pnpm check:i18n-catalogs` stays green; the i18n item is the final wording and en-GB audit."
  - "A closing item re-measures cost per filled form from this route's own log lines, because the gate's cost lines come from the onboarding route (the only route that exists before this run)."
  - "Default seeding for TDD per CLAUDE.md: every Accept line starts from a failing test written first (RED), then GREEN; stated once here and repeated as 'test first' in each line."
---

# Breakdown: Chat that fills the reservation-side staff forms

Progress lives in the checkboxes below. Implement checks items off as their
acceptance criteria are met. Every item follows the repo's TDD rule: write one
failing test, confirm it fails, then the minimal code to pass. `PRD SC n` is
the nth success criterion in `prd.md`; `US n` is the nth user story.

## Milestone 0: Gate. The pattern is proven at the cheap model's price

Demonstrable: `kill-test.md` holds a live result and a cost line, and a decision
that says go or stop.

- [ ] **Gate: onboarding kill test live result** — run the ten phrasings of
      `docs/features/chat-first-hospitality/kill-test.md` live against
      `POST /api/gen/onboarding` with the cheap default model (needs a model
      key), fill the table, and record the cost lines that set the per-filled-form
      dollar ceiling.
  - Accept: the "Live result: pending" section and every `pending` cell of the
    table are replaced by measured values; "Wrong or rejected: N of 10" is
    stated; Decision reads go (2 or fewer wrong) or stop. The file also records,
    from the `gen-onboarding cost log` and `gen-onboarding spend` lines of that
    run, the cost per turn and a proposed dollar ceiling per filled form with the
    reasoning (this closes the PRD open question and architecture Decision 8).
    Test first: a failing check that the file contains no `pending` cell, run
    before the result is written. Owner override 2026-11-30: this item runs on
    prod after Milestone 1 is deployed, not before the build. If the decision is
    stop, the chat toggle is removed from prod (revert or flag off) and the run
    goes back to the Owner.
  - Blocked by: —

## Milestone 1: The demo works on the new-reservation dialog

Demonstrable: typing "6 for the Garcias Friday at 7, window" in the
new-reservation dialog fills party size, date, time, guest and table, each marked.
The shared seam (route, gate, marks, panel) exists and is reused by every later form.

- [ ] **Generalise gen-runner patch-tool map** — edit the shared
      `services/agent/src/routes/gen-runner.ts`: replace the single hard-wired
      `onboarding_patch` case (lines 235-238) with a small map of patch-tool name
      to emitted event type, so both routes use it.
  - Accept: test first, beside `gen-runner.test.ts`: a run whose tool is
    `propose_form_patch` emits a `form_patch` line, and the existing
    `propose_onboarding_patch` case still emits `onboarding_patch`
    unchanged. A tool result with `ok:false` emits no patch line for either. The
    existing onboarding route tests pass untouched. Supports PRD SC 4.
  - Blocked by: —

- [ ] **Form-fill route with propose_form_patch** — add
      `services/agent/src/routes/gen-form-fill.ts` and `gen-form-fill-tools.ts`
      via `createGenRoute`: `POST /api/gen/form-fill`, request schema (form,
      messages max 6 and 600 chars, draft max 20 keys, tables max 100, date,
      timeZone, venueId, locale), prompt, `maxSteps: 4`, rate limit 60/hour per
      identity, `costLogLabel: "gen-form-fill cost log"` plus an `onRunCost` info
      line carrying the form id, and the no-write `propose_form_patch` tool with
      per-form `.partial().strict()` zod schemas (field lists as in the
      architecture data model), at most one call per turn.
  - Accept: test first, per case: signed-out request returns 401 and no model
    call (PRD SC 9); a body without `venueId` is rejected; a patch with a field
    not in that form's list returns `{ok:false}`; a valid patch returns `{ok:true, patch}`
    and the stream carries one `form_patch` line; the run emits the cost log line
    with the `gen-form-fill cost log` label and the form id (PRD SC 7); daily
    ceiling reached returns 503; the 61st request in an hour returns 429 with
    `Retry-After`. The route is registered where the other gen routes are.
  - Blocked by: Generalise gen-runner patch-tool map

- [ ] **Form-fill read tools and server refusals** — add `search_guests`
      (up to 5 matches of `{id, name, visitCount}`, no email or phone, via
      `api.guests.search` with the caller's bearer token) and `list_open_slots`
      (`HH:mm` list via `api.availability.getTimeSlots`, per-request memo), and
      the three refusals inside `propose_form_patch`.
  - Accept: test first: a `guestId` that no `search_guests` call returned in the
    same request is refused; a search with two or more matches plus a patch
    containing any guest field is refused (two seeded guests named Garcia, PRD
    SC 3); a new-reservation `startTime` not in the memoised slots for the
    patched date and party, or with no slots call made, is refused (PRD SC 4);
    search results contain no email or phone; an API error returns a short
    "couldn't look that up" tool result and the turn does not throw; every
    request the tools make is a GET (PRD SC 5).
  - Blocked by: Form-fill route with propose_form_patch

- [ ] **Extract shared chat stream and move FilledField** — create
      `form-chat/form-chat-stream.ts` holding the history trim, `isRecord`, abort
      test and fallback handling taken out of `onboarding-chat-stream.ts` (which
      imports them back), applying `form_patch` lines through the gate against the
      form's latest draft, merging each applied patch into a working copy, turning a
      rejection into chat text and stepping aside on a ceiling line or failure. Move
      `FilledField.tsx` and `FilledField.module.css` to a shared folder and
      re-export from `venue-onboarding/`.
  - Accept: test first: a second `form_patch` in one turn builds on the first;
    a rejected patch yields chat text naming the field and applies nothing
    (PRD SC 4); history over 6 messages or 600 characters is trimmed. The
    existing `onboarding-chat-stream.test.ts` and the onboarding component tests
    pass unmodified, and `venue-onboarding/FilledField` still resolves.
  - Blocked by: Generalise gen-runner patch-tool map

- [ ] **Patch gate and FormChatAdapter contract** — add
      `form-chat/apply-form-patch.ts` (shape-check an untrusted patch: known form id,
      that form's field names only, string values; call the adapter's `validate`;
      return `applied | rejected | malformed`) and the `FormChatAdapter` type
      (`form`, `draftOf`, async `validate`, `commit`).
  - Accept: test first, with a test-double adapter: unknown form id,
    unknown field and non-string value return `malformed` and call nothing; a
    rejecting adapter returns `rejected` with errors by field and `commit` is not
    called; an adapter whose `validate` throws is treated as `rejected` with the
    "could not check that" line and nothing is applied; an accepting adapter
    returns `applied`. Covers PRD SC 4.
  - Blocked by: Extract shared chat stream and move FilledField

- [ ] **Filled-marks hook** — add `useFilledMarks`: marks a field when a
      commit changed it (diff of the adapter's `draftOf()` before and after), unmarks
      it when its value later differs from the value the chat set, with no
      per-input handler; exposes the count for the summary line and reuses
      `focusFirstFilledField` for Review.
  - Accept: test first: a committed field is marked; a field the form re-picked
    after a party change (table) is marked too; typing a different value by hand
    removes that mark and leaves others; marks persist with no timer (no 12 s
    clear); a draft reset to its original values clears all marks. Covers PRD
    SC 1 (marks) and US 6.
  - Blocked by: Patch gate and FormChatAdapter contract

- [ ] **FormChatPanel and toggle** — add `FormChatPanel` (heading, bounded
      `ChatPanel` 22rem and 60dvh, summary line with Review, step-aside note, one
      example line per form, `requestContext` built with a `useLatest` getter so
      the long-lived stream reads current values, `useAuth().accessToken`) and the
      Fill with chat toggle (on state, focus to chat input on open and back to the
      button on close, Escape inside the chat input closes the chat only via
      `onKeyDown` `stopPropagation`). Adds `formChat.*` keys in en-US, es-MX and
      fr-CA.
  - Accept: test first: the request body carries `draft` equal to `draftOf()` at
    send time, including a hand edit made after mount (US 7, PRD SC 6); opening
    moves focus to the input, closing returns it to the toggle; Escape in the input
    closes the chat and does not reach a document-level `useEscapeKey` listener,
    a second Escape does; a ceiling line or stream failure closes the chat with one
    reason line, disables the button with that reason in its label and leaves the
    form editable; the toggle is not rendered when signed out or with no venue
    (PRD SC 9); `pnpm check:i18n-catalogs` passes.
  - Blocked by: Extract shared chat stream and move FilledField; Patch gate and FormChatAdapter contract; Filled-marks hook; Form-fill route with propose_form_patch

- [ ] **New-reservation adapter** — add
      `reservations/new-reservation-chat-adapter.ts`: `draftOf`, `validate` (the
      form's own rules plus the open-slot check against `api.availability.getTimeSlots`
      for the patched date and party, fail closed when the lookup fails) and
      `commit` in fixed order (party size through `handlePartySizeChange` first,
      then table and the rest; `guestId` resolved by `api.guests.get` then the
      dialog's `handlePick`).
  - Accept: test first: a time in an open slot is applied; a time not in an open
    slot is rejected with the open times listed ("No open slot at 3:00 am. Open
    times Sunday: ..."); a failed slot lookup fills no time and says it could not
    check open times; a failed `guests.get` is rejected; an explicit table beats the
    automatic one after a party change; guest contact fields prefill as a manual
    pick would and Clear still works. Wording follows architecture Decision 6: every
    patch passes the form's existing validators, and on this form a time patch
    must also match an open slot (PRD SC 4).
  - Blocked by: Patch gate and FormChatAdapter contract

- [ ] **Mount chat on NewReservationDialog** — add the toggle to the header,
      render `FormChatPanel`, and change `NewReservationDialog.module.css` so the
      dialog widens and takes a two-column grid only while the chat is on (single
      column off, today's dialog unchanged), chat above the form at phone width.
  - Accept: test first: with the chat off the rendered dialog and its CSS width
    match today's snapshot; with it on, a mocked `form_patch` fills party size,
    date, time, guest and table and each carries the Filled from chat mark with a
    summary "Filled 5 fields" and a working Review (PRD SC 1); no request other
    than GET leaves the dialog until Save is pressed (PRD SC 5).
  - Blocked by: FormChatPanel and toggle; New-reservation adapter

- [ ] **New-reservation fixtures and demo test** — ten fixture phrasings with
      expected field values for the new-reservation form (style of
      `gen-onboarding-kill-test.fixture.ts`), a unit test that every expected patch
      passes the adapter, and a test of the demo sentence "6 for the Garcias Friday
      at 7, window" with two seeded guests named Garcia.
  - Accept: test first: at least 8 of the 10 fixtures produce the expected values
    (PRD SC 2); the demo sentence first yields the question "Ana (12 visits) or
    Luis (3)?" with no guest field filled, then after "Ana" fills party size, date,
    time, guest and table, highlighted (PRD SC 1, SC 3, US 1, US 5); a hand-typed
    Party of 7 followed by "make it 8 pm" sends `draft.partySize === "7"` and the
    reply's patch carries no `partySize` (PRD SC 6, US 7). The demo runs as written.
  - Blocked by: Mount chat on NewReservationDialog; Form-fill read tools and server refusals

## Milestone 2: The other three forms

Demonstrable: the walk-in dialog, edit-reservation drawer and guest drawer each
fill from one sentence, reusing the milestone 1 seam.

- [ ] **Export edit drawer rules** — in `EditReservationDrawer.tsx` lift the
      end-after-start rule and the party-size integer rule (`register` options at
      about lines 162-170 and 180) into exported pure functions beside the drawer
      and call them from both the `register` options and the adapter. Behaviour
      unchanged.
  - Accept: test first: the exported functions return the same
    verdicts and messages as the inline rules for start 19:00 with end 18:00
    (`timeline.edit.endAfterStart`), end equal to start, party size 0, 2.5, empty
    and 6; the existing drawer tests pass unmodified.
  - Blocked by: —

- [ ] **Edit-reservation adapter and mount** — add
      `timeline/edit-reservation-chat-adapter.ts` (validates the merged draft, patched
      values over current, with the exported rules; table, occasion and seating via
      `useState` setters; `startTime`, `endTime`, `partySize`, `notes` via
      `setValue`), mount the toggle and panel in the rialto `Drawer`, switching from
      `size="default"` to the wider size only while the chat is on.
  - Accept: test first: "end it at 6 pm" with start 19:00 is rejected with the
    form's own `timeline.edit.endAfterStart` message, the end time unchanged and
    unmarked, and the chat says "18:00 is not after the 19:00 start; nothing was
    changed" (PRD SC 4, US 3); a valid patch fills and marks the fields; chat off
    leaves the drawer at its default size; no non-GET request until Save (PRD SC 5).
  - Blocked by: Export edit drawer rules; FormChatPanel and toggle

- [ ] **Walk-in adapter and mount** — add `timeline/walk-in-chat-adapter.ts`
      (`handlePick`, `handlePartySizeChange`, `setTableId`, `setValue("guestName")`;
      party size limited to the 8 the size buttons allow; no table patch when no table
      fits), mount toggle and panel, widen `WalkInDialog.module.css` while the chat is
      on.
  - Accept: test first: "party of 8, no name" fills party size 8 with a mark and
    leaves the table unfilled while the nothing-free caption shows; then "make it 6"
    changes party to 6, the table select returns with a fitting table filled and
    marked, and Seat now is enabled (UX scenario 3); "party of 12" fills nothing and
    the chat says walk-ins hold at most 8; a rejected patch is shown and not applied
    (PRD SC 4, US 2); no non-GET request until Seat now (PRD SC 5).
  - Blocked by: FormChatPanel and toggle; New-reservation adapter

- [ ] **Export createGuestFormSchema** — export `createGuestFormSchema` from
      `crm/GuestDrawer.tsx` (lines 22-37) so the adapter can validate with it. Moving
      it to a sibling module is allowed if the drawer imports it back.
  - Accept: test first: importing `createGuestFormSchema` from outside the
    drawer module returns the schema, rejects an invalid email and an empty name,
    and accepts the drawer's current valid values; drawer tests pass unmodified.
  - Blocked by: —

- [ ] **Guest-drawer adapter and mount** — add `crm/guest-drawer-chat-adapter.ts`
      (`name`, `email`, `phone`, `notes` through `setField`; `tags` and
      `dietaryRestrictions` through the reducer's `set_extras`; dietary values must be
      in `DIETARY_RESTRICTION_OPTIONS`; validates with `createGuestFormSchema`), mount
      the toggle in the header in both modes, enter edit mode (`set_editing`) when
      the chat opens, widen the drawer while the chat is on. Cancel edit clears every
      fill and mark, keeps the chat open and adds a chat line that changes were
      discarded.
  - Accept: test first: pressing Fill with chat in read-only mode enters edit mode
    and opens the chat; "Ana's phone is 555 0142, she's vegetarian" fills the phone
    and ticks Vegetarian, both marked (US 4); a dietary value outside the eight
    options is rejected; an invalid email is rejected and not applied (PRD SC 4);
    Cancel edit resets the form, clears marks, keeps the chat open and shows the
    discarded line; no non-GET request until Save (PRD SC 5).
  - Blocked by: Export createGuestFormSchema; FormChatPanel and toggle

- [ ] **Fixtures for walk-in, edit and guest forms** — ten fixture phrasings and
      expected field values per form, with a unit test that every expected patch
      passes that form's adapter.
  - Accept: test first: for each of the walk-in, edit-reservation and guest forms,
    at least 8 of 10 fixtures produce the expected values (PRD SC 2); each expected
    patch passes its adapter's `validate`; a rejected-patch case per form shows
    the reason and applies nothing (PRD SC 4).
  - Blocked by: Walk-in adapter and mount; Edit-reservation adapter and mount; Guest-drawer adapter and mount; Form-fill read tools and server refusals

## Milestone 3: Ready to ship

Demonstrable: all four forms localised, laid out at phone and desktop widths,
proven read-only, and costed.

- [ ] **i18n catalogs en-US, es-MX and fr-CA** — audit every `formChat.*` string
      and example line added by the items above for completeness and wording in
      en-US, es-MX and fr-CA, and en-GB only where its wording differs.
  - Accept: test first: `pnpm check:i18n-catalogs` fails when one new key is
    removed from es-MX, then passes with all `formChat.*` keys present in en-US,
    es-MX and fr-CA; no new user-visible string in the four forms or the panel is a
    literal in source (grep for the new components finds none); the shared
    `onboarding.chat.filledTag` and `onboarding.chat.filledGroup` keys are reused,
    not duplicated.
  - Blocked by: Mount chat on NewReservationDialog; Walk-in adapter and mount; Edit-reservation adapter and mount; Guest-drawer adapter and mount

- [ ] **Phone and desktop layout checks** — visual or e2e checks at phone and
      desktop widths for all four forms with the chat on and off, using
      `var(--rialto-*)` tokens and rialto components only.
  - Accept: test first (the spec fails until the layout is right): at desktop
    width each form shows chat and form side by side; at phone width the chat sits
    above the form, is at most 22rem high and 60dvh, scrolls inside, and the form's
    Save and Cancel remain reachable; with the chat off each form matches today's
    layout (PRD SC 8). New Playwright specs are picked up by the `rialto-web-e2e.yml`
    computed list; any new visual baselines are generated on the Linux runner, not
    committed from macOS.
  - Blocked by: Mount chat on NewReservationDialog; Walk-in adapter and mount; Edit-reservation adapter and mount; Guest-drawer adapter and mount

- [ ] **Cross-form safety tests** — one spec that, for each of the four forms,
      drives a chat turn and asserts the safety properties together.
  - Accept: test first, per form: a chat turn produces no non-GET request, and the
    save request happens only after the form's own save button is pressed (PRD SC 5);
    a signed-out render has no Fill with chat button and a signed-out request to
    `/api/gen/form-fill` returns 401 (PRD SC 9); a rejected patch is shown and not
    applied (PRD SC 4).
  - Blocked by: Walk-in adapter and mount; Edit-reservation adapter and mount; Guest-drawer adapter and mount; Mount chat on NewReservationDialog

- [ ] **Cost per filled form report** — run the fixture phrasings through the
      live route and report cost per turn and per filled form from the
      `gen-form-fill cost log` lines, comparing with the ceiling proposed by the gate
      item.
  - Harness (#11723): the live run prints cost per turn and per filled form after the
    scores. The Owner runs `RUN_FORM_FILL_LIVE=1 pnpm --dir services/agent test:live-form-fill`
    (paid, needs a model key) and records the printed figures in the Accept section named above.
  - Accept: a section added to `docs/features/chat-first-hospitality/kill-test.md`
    (or a new file under `docs/features/chat-fills-forms/` if that run's file is
    still not merged on the base branch) states the measured cost per turn and per
    filled form for each of the four forms and a joined query over the log lines that
    reproduces it (PRD SC 7); it states whether the gate's proposed ceiling holds
    and, if not, files the follow-up as a note here (no tracker issue). Test first: a
    check that the section has no `pending` cell.
  - Blocked by: Fixtures for walk-in, edit and guest forms; New-reservation fixtures and demo test

## Requirement trace

| PRD item                                             | Covered by                                                                                                                      |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| US 1 booking in one sentence                         | New-reservation adapter; Mount chat on NewReservationDialog; New-reservation fixtures and demo test                             |
| US 2 walk-in in one sentence                         | Walk-in adapter and mount; Fixtures for walk-in, edit and guest forms                                                           |
| US 3 edit a booking by chat                          | Edit-reservation adapter and mount; Export edit drawer rules; Fixtures for walk-in, edit and guest forms                        |
| US 4 guest details by chat                           | Guest-drawer adapter and mount; Export createGuestFormSchema; Fixtures for walk-in, edit and guest forms                        |
| US 5 ask which guest                                 | Form-fill read tools and server refusals; New-reservation fixtures and demo test                                                |
| US 6 see which fields were filled                    | Filled-marks hook; Extract shared chat stream and move FilledField; Mount chat on NewReservationDialog                          |
| US 7 hand edits reach the chat                       | FormChatPanel and toggle; New-reservation fixtures and demo test                                                                |
| SC 1 demo runs as written                            | Mount chat on NewReservationDialog; New-reservation fixtures and demo test                                                      |
| SC 2 8 of 10 per form                                | New-reservation fixtures and demo test; Fixtures for walk-in, edit and guest forms                                              |
| SC 3 ambiguous guest asks                            | Form-fill read tools and server refusals; New-reservation fixtures and demo test                                                |
| SC 4 every patch validated, rejection shown          | Patch gate and FormChatAdapter contract; each adapter item; Fixtures for walk-in, edit and guest forms; Cross-form safety tests |
| SC 5 chat never writes                               | Form-fill read tools and server refusals; each mount item; Cross-form safety tests                                              |
| SC 6 hand edit visible next turn                     | FormChatPanel and toggle; New-reservation fixtures and demo test                                                                |
| SC 7 cost through `logGenCost`                       | Form-fill route with propose_form_patch; Cost per filled form report                                                            |
| SC 8 phone and desktop layouts                       | Phone and desktop layout checks; each mount item                                                                                |
| SC 9 signed-in staff only                            | Form-fill route with propose_form_patch; FormChatPanel and toggle; Cross-form safety tests                                      |
| Shared-file edit: `gen-runner.ts` `onboarding_patch` | Generalise gen-runner patch-tool map                                                                                            |
| Shared-file edit: edit drawer rules exported         | Export edit drawer rules                                                                                                        |
| Shared-file edit: `createGuestFormSchema` exported   | Export createGuestFormSchema                                                                                                    |
| i18n en-US, es-MX, fr-CA                             | FormChatPanel and toggle; each mount item; i18n catalogs en-US, es-MX and fr-CA                                                 |

## Design gaps found

None. Two points for the Owner, neither a gap in the design: PRD SC 4 wording
needs the narrowing proposed in architecture Decision 6 (see Notes), and the
per-filled-form dollar ceiling is an output of the gate item, not an input here.

## Notes

- 2026-11-30: `prd.md` success criterion 4 still reads "Every patch passes the form's
  existing validator before it lands". The new-reservation form has no opening-hours
  validator, so the items above implement the architect's proposed wording
  (Decision 6: on that form a time patch must also match an open slot for the date
  and party size). The Owner or Implement should apply that wording to `prd.md`
  before Verify; this stage did not edit the PRD.
- 2026-11-30: Owner override: "Build everything and test on prod". The M0 gate no longer
  blocks later items. The Owner authorized merging the four milestone PRs (M0 to M3)
  once each has a green CI Gate and a passing reviewer verdict. M0's live test runs
  against prod after Milestone 1 deploys.
- 2026-11-30: `docs/features/chat-first-hospitality/kill-test.md` exists on this
  branch's base. The unmerged `chat-first-hospitality` run is not a dependency
  except for that file.

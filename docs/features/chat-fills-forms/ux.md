---
stage: ux-design
run: feature:chat-fills-forms
date: 2026-11-30
---

# UX: Chat beside the reservation-side staff forms

## Scenario walkthroughs

### 1. Two guests match the name (demo sentence)

- Actor and goal: Host books "6 for the Garcias Friday at 7, window" in the new-reservation dialog.
- Steps: opens the dialog, presses Fill with chat, types the sentence, sends. The chat finds two Garcias and asks "Ana (12 visits) or Luis (3)?" The guest field stays empty and no guest mark shows. The Host answers "Ana". The guest, party size, date, time and table fill and each shows the Filled from chat mark. The summary line reads "Filled 5 fields" with a Review action. The Host presses Review, checks the fields, presses Save.
- Result: completes.

### 2. Hand edit, then another chat turn

- Actor and goal: Host moves a booking to 8 pm and keeps the party size they just typed.
- Steps: with the chat open and the form filled, the Host types 7 in the Party field by hand. The Party mark disappears. The Host types "make it 8 pm" in the chat. Only the time changes. The chat's reply states the party is still 7.
- Result: completes.

### 3. No table fits

- Actor and goal: Host seats a walk-in of 8 and no free table holds 8.
- Steps: in the walk-in dialog the Host opens the chat and types "party of 8, no name". Party size 8 fills and carries the mark. The dialog replaces the table select with its nothing-free caption, so nothing fills for the table. The chat says no table holds 8 and asks whether to lower the party size. The Host types "make it 6". Party size changes to 6, the table select returns with a fitting table filled and marked, and the Host presses Seat now. If the Host would rather give up, they press Cancel and nothing is written.
- Result: completes.
- Out of range: if the Host types "party of 12", the chat says walk-ins hold at most 8 (the size buttons stop at 8), and fills nothing.

### 4. Patch rejected by the validator

- Actor and goal: Host moves a booking so it ends before it starts.
- Steps: in the edit drawer, with start time 19:00, the Host types "end it at 6 pm". The form's existing end-after-start check rejects the patch. The end time stays unchanged and has no mark. The chat says "18:00 is not after the 19:00 start; nothing was changed" and names the field.
- Result: completes.

### 5. Requested time has no open slot

- Actor and goal: Host books a time the venue has no open slot for.
- Steps: in the new-reservation dialog the Host types "Sunday at 3 am". That form has no hours validator, only the open-times strip. The chat checks the open slots instead. It fills no time, has no mark on it, and says "No open slot at 3:00 am. Open times Sunday: 17:00, 17:30, 18:00." The Host picks one in the strip or tells the chat which.
- Result: completes.

### 6. Guest drawer (Manager)

- Actor and goal: Manager adds a dietary note and a phone number to an existing guest.
- Steps: the Manager opens the guest drawer. It opens read-only. They press Fill with chat in the header. The drawer enters edit mode and the chat opens. The Manager types "Ana's phone is 555 0142, she's vegetarian". Phone fills, the Vegetarian checkbox ticks, and both carry the mark. The Manager reviews and presses Save. If they press Cancel edit instead, the form resets: every chat fill and mark clears, the chat stays open, and a chat line says the changes were discarded.
- Result: completes.

## Code facts

- New reservation — `apps/hospitality/src/components/reservations/NewReservationDialog.tsx`: a custom centered overlay (`styles.overlay`, `role="dialog"`), not the rialto Dialog. Guest, email, phone, date and time use react-hook-form `register`. Party size, table, occasion and seating preference are separate `useState` values. Guest is picked through `GuestLookup`.
- Walk-in — `apps/hospitality/src/components/timeline/WalkInDialog.tsx`: party size buttons and table select are `useState`. Guest is `GuestLookup` with `register("guestName")`. It has no date or time field. When no table fits it shows a caption instead of the table select.
- New reservation open times — same file: date and time are validated only as `required`. Opening hours appear only as `OpenTimesStrip` suggestions fed by `useOpenTimes`.
- Walk-in limits — `WalkInDialog.tsx`: party size buttons stop at 8 (`PARTY_SIZE_OPTIONS`). The Seat now button is `disabled={noTableFits}`.
- Edit reservation — `apps/hospitality/src/components/timeline/EditReservationDrawer.tsx`: a rialto `Drawer` (`size="default"`). Start time, end time, party size and notes use `register`. End time has an end-after-start check. Table, occasion and seating preference are `useState`. It has no guest field.
- Guest drawer — `apps/hospitality/src/components/crm/GuestDrawer.tsx`: a rialto `Drawer`. It opens read-only (`isEditing: false`) and shows fields only after Edit guest. State is `useFormState` plus a reducer, not react-hook-form. Cancel edit resets the form. Fields are name, email, phone, notes, tags and dietary checkboxes.
- Escape — `NewReservationDialog.tsx`: `useEscapeKey(handleClose, true)` closes the whole dialog from anywhere, including the chat input.
- Onboarding chat — `apps/hospitality/src/components/venue-onboarding/OnboardingChat.tsx`, `FilledField.tsx`, `OnboardingChat.module.css`: rialto `ChatPanel`, a `data-filled-from-chat` mark per field, a summary with a Review action, a panel bounded at `22rem` and `60dvh`, and a step-aside path on cost cap or stream failure.

## Flows

### Primary flow: fill a form by chat

1. The Host or Manager opens a form (new reservation, walk-in, edit drawer or guest drawer). The chat is closed. The Manager's guest drawer opens read-only.
2. The user presses Fill with chat in the form's header. The chat opens beside the form (desktop) or above it (phone). The button shows its on state. On the guest drawer this also enters edit mode.
3. The Host types an outcome and sends.
4. The chat applies a patch for each field it is sure of. Each filled field gets the Filled from chat mark. The summary line lists the count with a Review action.
5. If a value is ambiguous (two guests, two tables) the chat asks one question and fills nothing for that field until answered.
6. The Host presses Review. Focus moves to the first filled field.
7. The Host corrects any field by hand. That field loses its mark.
8. The Host presses the form's own save button. This is the only write.

### Alternate flow: turn the chat off

1. The Host presses the Fill with chat button again. The chat closes. Filled values and marks stay on the form.

## Screens

### New-reservation dialog with chat open

```
DESKTOP
+----------------------------------------------------------+
| New reservation                    [Fill with chat: ON] [x]|
+---------------------------+------------------------------+
| CHAT                      | Guest   [Garcia, Ana     v]  |
| You: 6 for the Garcias    |   * Filled from chat         |
|  Friday at 7, window      | Party   [6]  * Filled        |
| Bot: Two Garcias: Ana     | Date    [Fri 12/5] * Filled  |
|  (12 visits) or Luis (3)? | Time    [19:00]    * Filled  |
| You: Ana                  | Table   [Window 4 v] * Filled|
|                           | Occasion [none v]            |
| [type a message...] [Send]|                              |
| Filled 5 fields [Review]  | [Cancel]            [Save]   |
+---------------------------+------------------------------+

* = the "Filled from chat" mark on that field.

PHONE
+------------------------------+
| New reservation [Fill with chat: ON]|
| +--------------------------+ |
| | CHAT (22rem max, scrolls)| |
| | [message...]      [Send] | |
| | Filled 5 fields [Review] | |
| +--------------------------+ |
| Guest  [Garcia, Ana]  *      |
| Party  [6] *   Date [..] *   |
| ...                          |
| [Cancel]            [Save]   |
+------------------------------+

CHAT CLOSED: today's dialog plus the Fill with chat button in the header.
```

- Purpose: say the booking in one sentence, review what filled, save.
- Empty state: chat log shows one example line, such as "Try: 4 for Kim tomorrow at 6:30". All form fields are as they are today.
- Loading state: the chat shows a typing indicator. The form stays editable.
- Error state: see Failure states below.

### Walk-in dialog, edit drawer and guest drawer with chat open

Same pattern as the new-reservation dialog: the Fill with chat button sits in the header, the chat opens beside the form on desktop and above it on phone. The edit drawer and guest drawer widen on desktop to fit two columns. Each form fills only the fields it has: walk-in (party size, table, guest, occasion, seating), edit (start, end, party size, table, notes, occasion, seating), guest (name, email, phone, notes, tags, dietary). The guest drawer's chat is available in edit mode only: its button is in the header in both modes, and pressing it in read-only mode enters edit mode first. Cancel edit clears every chat fill and mark; the chat stays open.

- Purpose: describe the walk-in, the change or the guest details, review, save.
- Empty state: one example line suited to the form, such as "Try: party of 3, Kim, by the window".
- Loading state: typing indicator. The form stays editable.
- Error state: see Failure states below.

### Failure states (all four forms)

- Cost cap hit or stream fails: the chat closes with one line giving the reason. The form is fully usable. The button is disabled with the same reason in its label.
- Validator rejects a patch: the chat names the field and the reason in plain words. The field stays unchanged and unmarked.
- Signed-out session or no venue: the Fill with chat button is not shown.

## Conventions to match

- Use rialto `ChatPanel`, the `FilledField` mark and the summary-with-Review pattern from onboarding. Do not invent a second look.
- The chat panel keeps onboarding's bound: `22rem` high, at most `60dvh`, scrolls inside.
- Every string goes through i18n, as onboarding's `onboarding.chat.*` keys do.
- Focus: opening the chat moves focus to the chat input. Closing it returns focus to the button.
- Escape: pressed inside the chat input, it closes the chat only. A second Escape closes the form as it does today. Every other Escape rule of each form stays as it is.
- `docs/ux-patterns.md` does not exist. The `ux-patterns` skill was not run.

## Dependencies surfaced for Architect

- Party size, table, occasion and seating preference are `useState` in `NewReservationDialog` and `WalkInDialog`, while other fields use react-hook-form. A patch must reach both kinds. Architect decides the seam.
- `NewReservationDialog` is a custom overlay with a fixed dialog width, so a second column needs a CSS change there. The two drawers need a wider size.
- The Filled from chat mark exists only in onboarding (`FilledField.tsx`). It must be shared or copied for these forms.
- Hand edits must reach the chat before the next turn (PRD story 7). Architect decides how the form state is sent.
- The new-reservation form has no opening-hours validator, so the PRD criterion "every patch passes the form's existing validator" does not cover a closed time there. The chat must check open slots from `useOpenTimes`, or Architect adds a check. The PRD wording should be narrowed or the check added.
- The guest drawer uses `useFormState` and a reducer, a third state style beside react-hook-form and `useState`. The patch seam must reach it.
- `useEscapeKey` in `NewReservationDialog` is global. Escape inside the chat input needs a handler that stops it reaching the form.

## Deliberately not designed

- Voice input.
- A chat history that survives closing the form.
- Undo of a chat fill beyond editing the field by hand.
- Menu, table and floor plan forms, and the guest booking widget (out of scope in the PRD).
- Visual styling beyond reuse of onboarding's tokens.

## Review

- Review: independent (fresh reviewer subagent, given `idea.md`, `prd.md`, `ux.md` and the code paths). No Critical findings. Four High, all code-checked and fixed. Walkthroughs re-walked after the fixes.
- H1: scenario 3 used a party of 12, but walk-in size buttons stop at 8 — fixed: scenario uses 8, with an out-of-range line for 12.
- H2: scenario 3 had no way to seat the walk-in — fixed: the Host lowers the party by chat, the table select returns, Seat now enables; or cancels.
- H3: scenario 4 cited an hours validator that does not exist — fixed: scenario 4 now uses the edit drawer's end-after-start check, scenario 5 covers a time with no open slot, and the missing validator is recorded under Dependencies for Architect.
- H4: the guest drawer opens read-only and Cancel edit resets the form — fixed: scenario 6 added, the button enters edit mode, Cancel edit clears fills, and `useFormState` is in Code facts.
- Medium, fixed: story 4 now runs as Manager; the button label is the same in both sketches; a legend explains the mark; the edit drawer's occasion and seating state is recorded; Escape inside the chat input closes the chat first.

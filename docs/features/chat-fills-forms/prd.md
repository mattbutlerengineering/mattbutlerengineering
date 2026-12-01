---
stage: prd
run: feature:chat-fills-forms
date: 2026-11-30
ux: required
---

# PRD: Chat that fills the reservation-side staff forms

## Problem statement

Hosts and Managers hold an outcome in their head, such as "6 for the Garcias Friday at 7, window". The reservation forms make them turn it into guest, party size, date, time and table, one field at a time. In the Owner's words, saying the outcome is easier than configuring multiple fields. The onboarding wizard already fills its step forms from a chat, but no other form does.

## Solution

Each of four staff forms gets a chat panel beside it: the new-reservation dialog, the walk-in dialog, the edit-reservation drawer and the guest drawer. The user types an outcome. The chat matches real venue data (guest, open slot, table), fills the form's fields and highlights each field it filled. The user reviews, corrects by hand if needed, and presses the form's own save button. The chat never saves. When a guest name matches more than one record, the chat asks which one instead of guessing.

## Actors

- **Host** — signed-in staff who takes bookings and walk-ins during service.
- **Manager** — signed-in staff who does the Host's work and also edits the venue's guests and reservations.

## User stories

1. As a Host, I want to type a booking as one sentence and see the new-reservation dialog fill itself, so that I only review and press save.
2. As a Host, I want to type a walk-in as one sentence and see the walk-in dialog fill itself, so that I can seat them without field-by-field typing.
3. As a Host, I want to describe a change to a booking and see the edit drawer update its fields, so that I do not hunt for each field.
4. As a Manager, I want to describe a guest's details and see the guest drawer fill itself, so that I can update records by talking.
5. As a Host, I want the chat to ask me which guest I mean when two guests match, so that a booking never attaches to the wrong person.
6. As a Host, I want to see which fields the chat filled, so that I know what to check before I save.
7. As a Host, I want to edit any filled field by hand and have the chat know the new value on its next turn, so that chat and form never disagree.

## Success criteria

- [ ] The demo runs as written: typing "6 for the Garcias Friday at 7, window" in the new-reservation dialog fills party size, date, time, guest and table, and each filled field is highlighted.
- [ ] For each of the four forms, at least 8 of 10 fixture phrasings produce the expected field values, checked by a fixture test per form.
- [ ] When a guest name matches two or more records, the chat asks which one and fills no guest field until the user answers (test with two seeded guests named Garcia).
- [ ] Every patch passes the form's existing validators before it lands; on the new-reservation form, which has no opening-hours validator, a time patch must also match an open slot for the patched date and party size. A rejected patch is shown to the user and not applied (test per form).
- [ ] The chat never writes: no reservation, guest or walk-in is created or changed until the user presses the form's own save button (test asserts no write request from a chat turn).
- [ ] A field edited by hand shows its new value in the chat's next turn (test on one form).
- [ ] Each chat turn logs its cost through the existing `logGenCost` lines, so cost per filled form can be reported.
- [ ] The chat panel is usable beside each of the four forms at phone width and at desktop width (checked by a visual or e2e test at both widths).
- [ ] The chat is available only to signed-in staff of the venue. A signed-out request gets no chat (test).

## Out of scope

- Guest booking widget and waitlist join forms. Seeded in `docs/backlog.md`.
- Menu, table and floor plan forms. They become a later run once the registry is proven on these four.
- Saving from chat, with or without a confirm step. The form's own button stays the only write.
- One app-wide chat that opens the right form or fills multi-form flows. Seeded as the Moonshot.
- A new cost ceiling. The existing daily spend cap in the gen routes stays the only limit in this run.
- Fixing the onboarding chat or its pending kill test (#9381).

## Open questions

- Dollar ceiling per filled form, and which model price makes it hold — Architect, once the cheap model's price is measured.
- Which run owns the shared chat plumbing, this one or `chat-first-hospitality` — the Owner, before Architect.
- Does the onboarding kill test (#9381) have to pass first, since it is the only evidence the pattern works at the cheap model's price — the Owner.
- Where does the chat panel sit on a drawer or dialog at phone width — UX Design.

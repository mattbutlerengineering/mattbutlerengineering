---
id: ADR-107
title: List Pages Create Entries in a Header-Triggered Dialog
status: active
date: 2027-01-02
---

# ADR-107: List Pages Create Entries in a Header-Triggered Dialog

Implements [#15735](https://github.com/mattbutlerengineering/mattbutlerengineering/issues/15735). The Owner asked for one create-entry pattern, or clear rules for when each pattern applies.

## Context

Staff create a new record on several Hospitality pages. Two of those pages did the same job in two ways:

- `/hospitality/waitlist` kept an inline "Add to waitlist" form above the queue. On a phone the form hid behind "Add a Guest".
- `/hospitality/reservations` put **New reservation** in the page header (and in the empty day) and opened the form in a rialto `Dialog`.

The rest of the app already leans one way. Guests, Floor plans, Events, Timeline walk-in, and the Availability drawers all open a create form from a header action. Menus still opened **New menu** as an inline panel on the list. Rialto has no separate create-flow component: `Dialog` is the short modal, `Drawer` is the long side task, and both already trap focus, close on Escape, and honour `hasUnsavedChanges` ([ADR-100](ADR-100-typed-input-is-not-discarded-by-accident.md)). [ADR-046](ADR-046-every-page-has-one-primary-button-in-its-header.md) already puts the page's main action in the header. [ADR-049](ADR-049-hospitality-pages-share-one-body-state-and-overlay-pattern.md) already requires rialto overlays.

An always-visible form is faster for a host adding walk-ups in a burst. It also spends the top of the page on a form the host is not filling, pushes the queue down, and on a 320–375px phone either stacks three fields or hides behind a second pattern. A dialog costs one tap and then behaves like every other create in the app.

## Decision

A staff **list page** that creates a new record uses one pattern.

1. **Trigger.** The page header holds exactly one primary Button for the create (ADR-046). When the list is empty, `EmptyState` may repeat that action as a secondary Button that opens the same overlay. A page that already chose a single header button (Menus, #15349) keeps one button. The create form is not mounted in the page body.
2. **Surface.** A short create (waitlist party, guest, menu, reservation, walk-in, floor plan, event inquiry) opens in rialto `Dialog`, through the shared `CreateEntryDialog` when the form is a plain field stack. A long availability config create (date exception, block, alternate schedule) stays in rialto `Drawer`. No inline create card above a list. No hand-built `role="dialog"`.
3. **Focus.** Opening moves focus into the dialog (rialto's first control after the close button). Closing returns focus to the header trigger, unless the page places focus on the new row. Tab stays inside the dialog.
4. **Keyboard and Escape.** Escape and a backdrop tap close a clean form. A dirty form asks "Discard your changes?" first (ADR-100). Cancel and the close button close on purpose and do not ask. Enter in a single-line field submits.
5. **Validation.** Required fields and format checks run on submit, then on the next blur. The first problem is named in an `Alert` or on the field. A failed save keeps every typed value. The primary Button names the outcome ("Add to Waitlist", "Create menu").
6. **Mobile, 320px and 375px.** The header Button stays on the title row. The dialog panel is full width inside the overlay padding, fields stack in one column, and party-size chips wrap. No create form is squeezed into a three-column row above the list.
7. **After a successful create.** The overlay closes, a live region names what was added, and the new record is on the list. Focus returns to the header trigger, or to the new row when the page already does that. **Waitlist exception:** a host adding one walk-up is adding the next, so the dialog stays open, the form resets, and focus returns to Guest Name. That is the same rapid-add loop the inline form had.

These jobs are not list-page creates, and they keep their current surface:

- Adding a child on a record already open (menu section or dish, a table on a floor plan).
- A settings card whose result must stay on the card (a minted access token, a knowledge entry, a venue group).
- A detail page whose job is composing a document (an event proposal).
- A panel invite that is not the page's main action (Regulars Club on Guests).

## Consequences

- Waitlist and Menus lose the always-visible create form. Adding a party or a menu is one header tap, then the same dialog Reservations already uses.
- The waitlist queue is the first thing on the page at every width, which the phone layout already wanted.
- `CreateEntryDialog` owns the title, discard guard, Cancel-then-primary footer (ADR-047), and submit wiring. `src/create-entry-pattern.test.ts` fails CI when a list-page create form is mounted in the body, or when a new page grows a create `<form>` with no `Dialog`, `Drawer`, or `CreateEntryDialog`.
- Visual baselines for Waitlist and Menus change because the form leaves the page body.
- Rapid waitlist adds still skip a second tap after the first open. Closing the dialog between parties is the host's choice.

## Alternatives Considered

- **Make every create an inline form.** Fast for waitlist bursts, and wrong for Reservations: a booking form is long, and ADR-046 wants the main action in the header, not a form that scrolls away.
- **Keep both, with a rule that high-frequency queues stay inline.** Hosts would still learn two create gestures. Phone waitlist already hid the form, so the "always visible" speed was desktop-only.
- **Use a Drawer for every create.** Drawers fit long availability config. A four-field waitlist or menu form is a Dialog's job (rialto: Dialog for a short modal, Drawer for a long side task).
- **Close the waitlist dialog after every add.** Consistent with Reservations, and slower at the door. The rapid-add exception keeps the old loop inside the new surface.

## See Also

- [ADR-046](ADR-046-every-page-has-one-primary-button-in-its-header.md), [ADR-047](ADR-047-form-actions-sit-at-the-bottom-right-primary-last.md), [ADR-049](ADR-049-hospitality-pages-share-one-body-state-and-overlay-pattern.md), [ADR-100](ADR-100-typed-input-is-not-discarded-by-accident.md)

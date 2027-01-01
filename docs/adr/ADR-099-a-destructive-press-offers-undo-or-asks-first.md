---
id: ADR-099
title: A Destructive Press Offers Undo or Asks First
status: active
date: 2027-01-01
---

# ADR-099: A Destructive Press Offers Undo or Asks First

Accepted by the Owner on 2027-01-01 from the [December 2026 UX audit](../audits/ux-skills-2026-12.md) (findings U1, U9 and U12).

## Context

One press could end a guest's request, delete a note or move a table to the wrong status, with no way back. Dialogs also used "Cancel" for two opposite things: on a payment step it cancelled the booking, and on a close-the-venue dialog it closed the dialog.

## Decision

1. An action that can be reversed happens at once and shows a toast with Undo.
2. An action that cannot be reversed asks first, in a destructive `ConfirmDialog`. The title names the thing and the description says what happens to it. In the hospitality app that is `ConfirmButton`.
3. "Cancel" on a button means only "close this without doing anything". A button that ends something says what it ends, such as "Cancel booking" or "Don't close".
4. Routine service taps, such as seating a party or clearing a table, never ask. They offer Undo.

## Consequences

- A wrong table status can be undone for five minutes. The server refuses when a booking already depends on the new status, so Undo never breaks a seating.
- Some actions need a restore route on the server before they can offer Undo. Until they have one, they ask.

## Alternatives

**Confirm everything.** Staff would click through by habit, and then the question protects nothing.

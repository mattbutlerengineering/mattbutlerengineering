---
id: ADR-100
title: Typed Input Is Not Discarded by Accident
status: active
date: 2027-01-01
---

# ADR-100: Typed Input Is Not Discarded by Accident

Accepted by the Owner on 2027-01-01 from the [December 2026 UX audit](../audits/ux-skills-2026-12.md) (finding U10).

## Context

A tap beside a dialog or a press of Escape closed it at once. A host halfway through a phone booking lost the name, phone number and notes with no warning.

## Decision

1. A `Dialog` or `Drawer` with a form in it passes `hasUnsavedChanges`. While that is true, Escape and a tap on the backdrop ask "Discard your changes?" before anything closes.
2. Rialto owns the question and its wording in every locale. The safe answer, "Keep editing", has focus first, and a second Escape takes it.
3. The close button and the form's own Cancel do not ask. They are pressed on purpose.
4. Values the chat filled in count as changes. Values the page picks by itself, such as a suggested table, do not.

## Consequences

- Hospitality forms compute the flag with `useUnsavedChanges`, which compares the form with what it opened with.
- `apps/hospitality/src/unsaved-changes.test.ts` fails on a dialog with fields that does not pass the prop. The few exceptions are listed there with a reason.

## Alternatives

**Never close on the backdrop.** It slows every dialog that only shows something.

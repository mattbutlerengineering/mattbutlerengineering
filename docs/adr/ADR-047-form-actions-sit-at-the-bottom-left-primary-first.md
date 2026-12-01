---
id: ADR-047
title: Form Actions Sit at the Bottom Left, Primary First
status: active
date: 2026-11-30
---

# ADR-047: Form Actions Sit at the Bottom Left, Primary First

The Owner asked for this in session on 2026-11-30 (issue #10780, implementation #10781). The number 047 is provisional: it was the next free number against `origin/main` at writing, and the final number is taken at merge per the ADR protocol.

## Context

Forms in the availability section place their actions in four different ways:

- The regular and seasonal hours editors use `components/availability/EditorSaveBar.tsx`: bottom, right-aligned, Discard then Save, sticky while there are changes.
- Booking rules uses the `.footer` from `ScheduleFormParts.module.css`: bottom right, Cancel then Save.
- `CompareServices.tsx` puts Save on the right of a footer row, with the preview rendered below it, so Save is not the last thing on the page.
- The Add special dates sheet and the Close and Pause dialogs use their own footers.

The app has no shared form-actions component. Only `EditorSaveBar` exists, and only the two hours editors use it.

## Decision

1. Form actions are the last element of the form, left-aligned at the bottom.
2. The primary submit Button comes first, then the secondary action (Cancel or Discard).
3. One shared component renders them. It is the generalized `EditorSaveBar`, and it keeps today's behavior: sticky while the form has changes, and Save stays focusable with a press moving focus to the first problem (ADR-044).
4. Dialog and sheet footers follow the same order and alignment.
5. Nothing that belongs to the form renders after the actions. A preview or summary goes above them.

## Consequences

- The five form surfaces above move to the shared component under #10781.
- Reading order matches focus order: the primary is the first action reached after the last field.
- On phones the buttons already sit at the start, so the layout no longer changes with width.
- Visual baselines for the changed pages are regenerated.

## Alternatives Considered

- **Keep right-aligned actions.** It is the common web convention, and the Owner chose left.
- **Per-form footers with a lint rule.** No rule can see layout. A shared component enforces it by construction.
- **Primary last (Cancel then Save).** It matches the old layout, but it puts the secondary action first in reading and focus order.

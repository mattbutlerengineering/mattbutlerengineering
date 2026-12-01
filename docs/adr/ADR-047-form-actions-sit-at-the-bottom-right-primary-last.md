---
id: ADR-047
title: Form Actions Sit at the Bottom Right, Secondary Then Primary
status: active
date: 2026-11-30
---

# ADR-047: Form Actions Sit at the Bottom Right, Secondary Then Primary

The Owner set this in session on 2026-11-30 by pointing at the Seat walk-in dialog as the target layout (issue #10780, implementation #10781). An earlier message in the same session said "bottom left"; the Owner's screenshot, which shows the buttons at the bottom right, replaced it. The number 047 is provisional: it was the next free number against `origin/main` at writing, and the final number is taken at merge per the ADR protocol.

## Context

Forms in the availability section place their actions in four different ways:

- The regular and seasonal hours editors use `components/availability/EditorSaveBar.tsx`: bottom, right-aligned, Discard then Save, sticky while there are changes. On phones the buttons drop to the start.
- Booking rules uses the `.footer` from `ScheduleFormParts.module.css`: bottom right, Cancel then Save.
- `CompareServices.tsx` puts Save on the right of a footer row, with the preview rendered below it, so Save is not the last thing on the page.
- The Add special dates sheet and the Close and Pause dialogs use their own footers.

The Seat walk-in dialog is the layout the Owner wants everywhere: Cancel (secondary) then "Seat now" (primary), both at the bottom right, below the last field.

The app has no shared form-actions component. Only `EditorSaveBar` exists, and only the two hours editors use it.

## Decision

1. Form actions are the last element of the form, right-aligned at the bottom, at every width.
2. The secondary action (Cancel or Discard) comes first and the primary submit Button comes last, as in the Seat walk-in dialog.
3. The primary Button's label names the outcome ("Seat now", "Save changes"), not "Submit".
4. One shared component renders them. It is the generalized `EditorSaveBar`, and it keeps today's behavior: sticky while the form has changes, and Save stays focusable with a press moving focus to the first problem (ADR-044).
5. Dialog and sheet footers use the same component, order and alignment.
6. Nothing that belongs to the form renders after the actions. A preview or summary goes above them.

## Consequences

- Most surfaces already match. The deviations are `CompareServices` (Save above the preview), the phone layout of `EditorSaveBar`, and any dialog or sheet footer with its own markup. They move to the shared component under #10781.
- The primary is the last control in reading and focus order, which is where a user expects to confirm.
- Visual baselines for the changed pages are regenerated.

## Alternatives Considered

- **Bottom left, primary first.** It was the first request in the session. The Owner replaced it with the Seat walk-in layout.
- **Per-form footers with a lint rule.** No rule can see layout. A shared component enforces it by construction.

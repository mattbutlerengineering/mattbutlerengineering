# ConfirmDialog

A purpose-built yes or no question with an icon, a confirm button and a cancel button.

## When to use

Before an action the user may regret, and for any irreversible one use `variant="destructive"`. Forms or more than two choices: [Dialog](Dialog.md). Prefer undo for reversible actions. Full flow: [destructive confirmation](../patterns/destructive-confirmation.md).

## Content

`title` is the question that matches the opener (`Cancel this reservation?`). `confirmLabel` repeats the action; the cancel label is `Keep reservation` when destructive ([buttons in dialogs](../content/component-text.md#buttons-in-dialogs)). Never `OK` or `Yes`.

## States

Closed, open default, open destructive (red confirm button). Loading and error are not built in.

## Accessibility

- Built on [Dialog](Dialog.md): focus trap, Escape cancels, focus returns to the opener.
- Default variant: `role="dialog"`, focus starts on confirm.
- Destructive variant: `role="alertdialog"`, focus starts on cancel so Enter does not destroy by accident.
- The icon is `aria-hidden`; urgency is also in the title text, not only the red button.

## Consistency

Hospitality has 13 files using it; keep it the only confirmation component. Use `destructive` for deletes and discards, not a `primary` Button inside a Dialog.

## Do and don't

| Do                                                                            | Don't                                  |
| ----------------------------------------------------------------------------- | -------------------------------------- |
| `<ConfirmDialog variant="destructive" title="Delete item?" onConfirm={..} />` | A Dialog with two buttons for a delete |

## Gaps

None found.

Decision: [ADR-057](../../../../docs/adr/ADR-057-loading-success-and-failure-have-one-pattern-each.md) sets how loading, success and failure show.

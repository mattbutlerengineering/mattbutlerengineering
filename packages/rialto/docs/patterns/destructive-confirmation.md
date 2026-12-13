# Destructive confirmation

Ask before an action that cannot be undone, and offer undo when it can be.

## When to use

Cancel a reservation, delete a guest, discard unsaved edits, remove a room. If the action is reversible, skip the dialog: do it, then offer `Undo` in a `Toast`. Asking every time teaches people to click through.

## Components

`ConfirmDialog` (with `variant="destructive"`), `Button`, `Toast`. For a confirmation that needs fields (a cancellation reason), use `Dialog` instead; see the [decision tree](../decision-tree/index.md).

## Anatomy

1. Title: the action as a question (`Cancel this reservation?`).
2. Description: the consequence (`The guest will be told.`).
3. Confirm button repeats the action (`Cancel reservation`) in the destructive style.
4. Dismiss button keeps the thing (`Keep reservation`); it takes initial focus.

## States

- **Closed**: the trigger is an ordinary button; the destructive style belongs to the confirm button only.
- **Open**: focus moves to the dismiss button; Escape dismisses.
- **Confirming**: the confirm button shows loading and the dialog stays until the request finishes.
- **Failed**: the dialog stays open with an `Alert` that says what happened and what to do.
- **Done**: close and show a `Toast` (`Reservation cancelled`).

## Accessibility

- `ConfirmDialog` traps focus, labels the dialog from its title, and returns focus to the trigger on close.
- Never pre-focus the destructive button.
- The words differ by job: Cancel, Close, Discard and Delete are not interchangeable ([vocabulary](../content/vocabulary.md)).

## Do and don't

| Do                                    | Don't                                    |
| ------------------------------------- | ---------------------------------------- |
| Name the thing: `Delete Maria Lopez?` | `Are you sure?`                          |
| Label the buttons with verbs          | `OK` and `Cancel`, which can mean either |
| Offer undo for reversible actions     | Confirm every low-risk action            |
| State who is affected                 | Hide the consequence                     |

## Worked example

```tsx
import { Button, ConfirmDialog, useToast } from "@mattbutlerengineering/rialto";
import { useState } from "react";

export function CancelReservationButton({ cancel }: { cancel: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const { toast } = useToast();

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Cancel reservation
      </Button>
      <ConfirmDialog
        open={open}
        variant="destructive"
        title="Cancel this reservation?"
        description="The guest will be told."
        confirmLabel="Cancel reservation"
        cancelLabel="Keep reservation"
        onCancel={() => setOpen(false)}
        onConfirm={async () => {
          await cancel();
          setOpen(false);
          toast({ title: "Reservation cancelled" });
        }}
      />
    </>
  );
}
```

# UndoToast

A notice that the agent saved something, with an Undo button and the time Undo works until.

## When to use

`ChatPanel` shows it under a saved card when the host passes `onUndo` and the save report carries `undoableUntil`. Use it alone for the same job elsewhere. A passing result with no Undo: [Toast](Toast.md). Rialto cannot undo anything: without `onUndo` and a window still in the future there is no button and no mention of Undo. Guest-facing effects (a sent message, a charge) must never be reported as undoable; that is the server's call, not this component's.

## Content

`what` names the record in staff words ("Table 4"); the toast adds "Agent saved". The window is a clock time ("Undo until 3:42 PM"), localized. After a try: "Undoing...", "Undone", "Could not undo. Try again.", or "Undo window ended" ([component text](../content/component-text.md)).

## States

Open (Undo on offer), undoing (a request in flight), undone, expired (Undo is `aria-disabled`), and failed (back to open with the error; Undo can be pressed again inside the window). With no Undo it is a plain notice.

## Accessibility

- A `role="group"` named by its own text. Its title and its status line are `role="status"` regions, filled one render after mount so a save and each change of state ("Undoing...", "Undone", a failure) are announced. The Undo button sits outside them. The clock time never ticks, so nothing re-announces.
- Undo is a real button, 44px high. Once undone or expired it stays in place with `aria-disabled`, so focus is never dropped.
- Dismissal pauses on hover and while focus is inside; a focused toast is never dismissed. The window itself follows the clock and does not pause.
- The progress bar is `aria-hidden` and omitted under reduced motion; the words state the window.

## Consistency

Glass surface and gold start border as Toast. The countdown bar matches Toast's.

## Do and don't

| Do                                                         | Don't                                      |
| ---------------------------------------------------------- | ------------------------------------------ |
| Pass `undoableUntil` only for writes the server can revert | Offer Undo for a guest-facing effect       |
| Name the record staff will recognise                       | Name the tool                              |
| Reject `onUndo` when it failed                             | Resolve and leave staff thinking it worked |

## Gaps

- The server side of undo is tracked in #12049; until it sends `undoableUntil`, no save shows Undo.
- `undoableUntil` is read once, when the toast mounts.

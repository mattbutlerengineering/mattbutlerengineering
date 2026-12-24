# Dialog

A modal panel centred over a backdrop, for a task or detail that needs the user's full attention.

## When to use

Short forms and details that block the page until closed. A yes or no question: [ConfirmDialog](ConfirmDialog.md). A longer side task that keeps context: Drawer. A message that does not block: [Alert](Alert.md). See [destructive confirmation](../patterns/destructive-confirmation.md).

## Content

`title` states the task, six words or fewer; buttons repeat the action ([buttons in dialogs](../content/component-text.md#buttons-in-dialogs)). `description` is one sentence.

## States

Open or closed (the caller owns `open`); enter and exit animation. Loading, error and empty are the body's job.

## Accessibility

- Panel is `role="dialog"` (`role="alertdialog"` is an option), `aria-modal`, named by `aria-labelledby` the title, else a default `aria-label`; `description` is `aria-describedby`.
- Focus: trapped; on open moves to the first control after the close button; on close returns to the opener (`returnFocus`, default true).
- Keyboard: Escape closes; Tab and Shift+Tab cycle inside.
- Backdrop click closes. The close button has a localized `aria-label`.
- A scrollable body gets a label so it can be reached by keyboard.
- Reduced motion: the enter and exit animation is replaced by the reduced preset.
- Touch target: the close button expands to a 44×44px minimum under `@media (pointer: coarse)` (ADR-054), matching Drawer.

## Consistency

Footer actions go in `footer`, primary last. One Dialog at a time; do not stack. Pass `title` so the dialog has a visible name.

## Do and don't

| Do                                                              | Don't                                                |
| --------------------------------------------------------------- | ---------------------------------------------------- |
| `<Dialog open onClose={close} title="Edit guest" footer={...}>` | A Dialog with only "Are you sure?"                   |
| Leave `returnFocus` on                                          | `returnFocus={false}` without placing focus yourself |

## Gaps

None found.

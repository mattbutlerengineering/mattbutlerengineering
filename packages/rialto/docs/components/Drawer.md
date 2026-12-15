# Drawer

A panel that slides in from an edge over a backdrop, for secondary content that should not replace the page.

## When to use

A form, a settings panel or a detail view that keeps the page behind it in view. A short decision that must interrupt: [Dialog](Dialog.md) or [ConfirmDialog](ConfirmDialog.md). A panel next to one control: [Popover](Popover.md). See the [decision tree](../decision-tree/index.md).

## Content

`title` names the task, six words or fewer; `description` is one sentence ([component text](../content/component-text.md)). Put the actions in `footer`, so they stay in view while the body scrolls.

## States

Closed by default; the caller owns `open` and `onClose`. `side` is `right` (default), `left` or `bottom`. `size` is `default`, `wide`, `full` or `compact`; `compact` is a sheet beside a working surface and does not replace it. It locks body scroll while open and closes on Escape or a backdrop click. Loading, error and empty belong to the content.

## Accessibility

- `role="dialog"` with `aria-modal="true"`. Named by `title` through `aria-labelledby`, else the built-in "Drawer" label; `description` is linked with `aria-describedby`.
- Escape closes it. Tab and Shift+Tab cycle inside (focus trap).
- Focus moves in on open and returns to the opener on close.
- The close button is 28 px, and 44 px square on a coarse pointer.
- Reduced motion follows the motion preset.

## Consistency

Always pass a `title`. Use `right` on wide screens and `bottom` on a phone. One Drawer open at a time; do not stack a Drawer on a Dialog.

## Do and don't

| Do                                                                      | Don't                           |
| ----------------------------------------------------------------------- | ------------------------------- |
| `<Drawer open onClose title="Settings" footer={<Button>Save</Button>}>` | Use it for a yes or no question |
| Keep the primary action in `footer`                                     | Open it without a `title`       |

## Gaps

- No built-in responsive switch of `side`; the caller chooses.

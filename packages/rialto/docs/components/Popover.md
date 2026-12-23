# Popover

A panel anchored to its trigger, opened by click, for controls that belong next to the thing they change.

## When to use

Filters, a small form or rich controls tied to one element. A list of actions: [DropdownMenu](DropdownMenu.md). A plain hint: [Tooltip](Tooltip.md). A preview that opens on hover: HoverCard. A task that blocks the page: [Dialog](Dialog.md). See the [decision tree](../decision-tree/index.md).

## Content

`title` is optional and names the panel, a few words ([component text](../content/component-text.md)). Keep the body short; if it scrolls, use Drawer or Dialog.

## States

Closed by default. Uncontrolled it opens from its trigger; controlled, pass `open` and `onOpenChange`, which is called on every request (trigger, Escape, outside click, close button). `placement` picks the side. `solid` paints the opaque surface instead of glass; use it for a panel of form controls. Disabled, loading, error and empty belong to the content, not the Popover.

## Accessibility

- The panel is `role="dialog"` with `aria-modal="true"`. When `title` is provided, the dialog is named via `aria-labelledby` pointing to the visible title element; otherwise it falls back to `aria-label` with the built-in "Popover" label. The trigger gets `aria-haspopup="dialog"`, `aria-expanded` and `aria-controls`.
- Enter or Space on the trigger opens and closes it. Escape closes it. Tab and Shift+Tab cycle inside the panel (focus trap).
- Focus moves into the panel on open and returns to the trigger on close.
- Reduced motion follows the motion preset.
- Touch target: the trigger owns it; keep controls inside the panel at the Button and Input sizes.

## Consistency

Give the panel a `title` when it has more than one control. One Popover open at a time. Do not open a Popover from inside a Tooltip or HoverCard.

## Do and don't

| Do                                                  | Don't                                          |
| --------------------------------------------------- | ---------------------------------------------- |
| `<Popover trigger={<Button>Filter</Button>} solid>` | Put a list of actions in it (use DropdownMenu) |
| Return focus to the trigger by closing, not by hand | Put the only way to finish a task in it        |

## Gaps

None found.

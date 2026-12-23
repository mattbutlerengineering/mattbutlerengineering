# Toolbar

A group of related controls that is one Tab stop, with arrow keys moving between them.

## When to use

A row of related actions such as formatting or view controls, where Tab through each would be tedious. A list of actions behind one trigger: [DropdownMenu](DropdownMenu.md). Choose one of a few options: `SegmentedControl`. Independent form fields: leave them as separate tab stops. See the [decision tree](../decision-tree/index.md).

## Content

The toolbar has no text of its own; its controls carry the labels. Give the toolbar an `aria-label` that names the group, such as "Formatting" ([component text](../content/component-text.md)). Use `ToolbarSeparator` between groups of controls.

## States

The toolbar itself has only default. Each control keeps its own states. A disabled control is skipped by arrow keys. There is no loading, error or empty state.

## Accessibility

- Root is `role="toolbar"` with `aria-orientation` set. A name is required but not enforced: pass `aria-label` or `aria-labelledby`.
- One tab stop: the last focused enabled control, else the first, has `tabindex` 0 and the rest `-1`.
- Keyboard: ArrowRight and ArrowLeft move in a horizontal toolbar, ArrowDown and ArrowUp in a vertical one, wrapping at the ends. Home and End jump to the first and last. Horizontal arrows are mirrored in RTL.
- Text inputs preserve caret movement (`Home`/`End`, non-edge arrows, and collapsing an active selection) and move focus out of the field when pressing an arrow key at the collapsed start or end edge. Vertical toolbars also preserve `ArrowUp`/`ArrowDown` in `<textarea>`, `contentEditable`, and `input[type="number"]`.
- Controls found: `button`, `a[href]`, `input`, `select`, `textarea`, `[role="button"]` and `[tabindex]`.
- `ToolbarSeparator` is `role="separator"` and is drawn across the toolbar's axis.
- Reduced motion, announcements: none.

## Consistency

- Pass `toolbarOrientation` to `ToolbarSeparator` when the toolbar is vertical.
- Use the same control type and size in one toolbar, such as [IconButton](IconButton.md) throughout.
- Text inputs keep caret movement for `Home`/`End`, selection collapsing, and non-edge arrows; arrows at the collapsed start or end edge move focus to the adjacent toolbar control.
- Keep a toolbar to a handful of controls; split long ones into several named toolbars.

## Do and don't

| Do                                      | Don't                                   |
| --------------------------------------- | --------------------------------------- |
| Name it with `aria-label`               | Leave the toolbar unnamed               |
| Use `IconButton` with its own labels    | Use unlabeled icons                     |
| Separate groups with `ToolbarSeparator` | Space groups with empty elements        |
| Disable a control with `disabled`       | Hide it with CSS and leave it focusable |
| Keep it to a few related controls       | Put a form in it                        |

## Gaps

- Nothing enforces an accessible name on the toolbar.
- Controls added after mount are picked up on the next render only.

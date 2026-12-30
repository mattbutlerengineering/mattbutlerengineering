# DropdownMenu

A click-triggered list of actions.

## When to use

Three or more secondary actions on a row or card, such as Edit, Duplicate, Delete. Picking a value for a form: [Select](Select.md). Right-click actions: ContextMenu. One or two actions: show them as Buttons. See the [decision tree](../decision-tree/index.md).

## Content

Item labels are verb first for actions ([component text](../content/component-text.md)). A `destructive` item opens a [ConfirmDialog](ConfirmDialog.md) rather than acting at once.

## States

Closed, open, item default, hover or focus, disabled item, destructive item. Items may carry an `icon` and a `shortcut` hint; entries may be dividers or section labels. `align` (`left` or `right`) and `side` (`bottom` or `top`) place it.

## Accessibility

- Popup is `role="menu"` named by the trigger (`aria-labelledby`); items are `role="menuitem"`; dividers `role="separator"`; section labels `role="presentation"`.
- Trigger gets `aria-haspopup="menu"`, `aria-expanded` and `aria-controls` while open.
- The trigger needs a descriptive accessible name. Icon-only triggers (`•••`) must set `aria-label`; a development warning fires when the name is missing or has no letter or digit. The open menu is named from the trigger.
- Keyboard (from JSDoc): Enter, Space or ArrowDown open from the trigger onto the first enabled item; ArrowDown and ArrowUp move, wrapping; Home and End jump; Enter or Space chooses; Escape closes; Tab closes and moves on.
- Focus: moves to the first item on open, returns to the trigger on close.
- A shortcut hint is text only: the menu does not bind it.
- Touch target: menu items enforce `min-block-size: 44px` under `@media (pointer: coarse)` (ADR-054).

## Consistency

Trigger is usually a Button or IconButton with an accessible name. One menu per row; keep destructive items last, after a divider. Hospitality has 5 files using it.

## Do and don't

| Do                                                                               | Don't                          |
| -------------------------------------------------------------------------------- | ------------------------------ |
| `{ id: "delete", label: "Delete", destructive: true, onSelect }` after a divider | Navigation links as menu items |

## Gaps

None found.

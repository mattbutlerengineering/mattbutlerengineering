# Tree

A nested list of items the user expands, collapses and selects.

## When to use

Hierarchy with several levels: a menu structure, a floor plan grouped by room and table. Two levels of plain sections: [Accordion](Accordion.md). A flat pick: [Select](Select.md). Site navigation: [Sidebar](Sidebar.md). See the [decision tree](../decision-tree/index.md).

## Content

`label` is a short noun, unique among siblings ([component text](../content/component-text.md)). Give each node a stable `id`. Keep depth to three or four levels. `icon` is optional and decorative.

## States

Default, hover, focus, expanded, collapsed, selected and disabled (`node.disabled`) are shown. No loading, error or empty state: render [EmptyState](EmptyState.md) when `data` is empty.

## Accessibility

- Root `role="tree"`; items `role="treeitem"` with `aria-selected`, `aria-expanded` on nodes with children, `aria-disabled` when disabled; child groups `role="group"`. Each item exposes `aria-level`, `aria-posinset` and `aria-setsize` so assistive tech can announce hierarchy.
- The tree is one tab stop; focus moves inside it with the arrow keys.
- Keyboard: ArrowDown and ArrowUp move; ArrowRight expands or goes to the first child; ArrowLeft collapses or goes to the parent; Home and End jump; Enter or Space selects and toggles; typing a character jumps to a match.
- Name the tree with `aria-label`; it has no default name.
- Selection is shown by more than colour; keep labels distinct.

## Consistency

- Single selection only: `selectionMode="single"`, or `"none"` for a browse-only tree.
- Control `expanded` with `onExpandedChange`, or use `defaultExpanded`; do not mix.
- Leave `indent` at its default of 20px unless a panel is very narrow.

## Do and don't

| Do                                 | Don't                        |
| ---------------------------------- | ---------------------------- |
| Give the tree an `aria-label`      | Leave it unnamed             |
| Use stable `id`s                   | Use array index as `id`      |
| Keep depth to three or four levels | Nest deeper and hide content |

## Gaps

- No multi-select, no drag and drop, no async children.

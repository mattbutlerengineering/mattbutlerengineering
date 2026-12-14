# DataTable

A sortable grid of rows with optional row selection.

## When to use

Rows the user sorts or selects: a guest list with bulk actions, a reservation report. Read-only rows with sort only: [Table](Table.md). A few label and value pairs about one record: [DataList](DataList.md). Rows in a venue-specific layout: the hospitality list components. See the [decision tree](../decision-tree/index.md).

## Content

Column `header` is a short noun, sentence case ([component text](../content/component-text.md)). Mark the column that names the row `rowHeader: true`, so a screen reader announces the row by it. `emptyMessage` says what is missing and what to do, not just "No data". `selectionLabel` names the row for its checkbox, for example "Select Ana Ruiz".

## States

Default, hover, focus and selected are shown. Sorted columns show an arrow. Empty shows `emptyMessage` in one full-width row. It has no loading or error state: the caller renders [Skeleton](Skeleton.md) or [Alert](Alert.md) in place of the table.

## Accessibility

- Root is a native `table` with `role="grid"`; headers are `columnheader`, cells `gridcell`, the `rowHeader` column `rowheader`.
- Pass `label`: it becomes the grid's accessible name and the name of the scroll region.
- Sorting cycles ascending, descending, none, announced through `aria-sort` on the active header. A sortable header is a button.
- Selection renders a checkbox per row and an indeterminate select-all, and sets `aria-selected` and `aria-multiselectable`.
- Keyboard: Enter or Space sorts the focused header; Space toggles the focused row checkbox; arrow keys scroll when the grid overflows.
- Only an overflowing grid becomes a tab stop, as a labelled `group`. A grid that fits adds none.
- Selection is shown by checkbox and `aria-selected`, not by row colour alone.

## Consistency

- Pick one `density` per screen and keep it. `striped` is for long lists only.
- Right-align numbers with `align: "right"`; leave text left.
- Control sort and selection together or not at all: pass `sort` with `onSortChange`, `selectedKeys` with `onSelectionChange`.
- Row actions go in a last column; this grid has no `ariaLabel` for an empty header, so give the column a real `header`.

## Do and don't

| Do                                     | Don't                                 |
| -------------------------------------- | ------------------------------------- |
| Set `label` and a `rowHeader` column   | Leave the grid unnamed                |
| Supply `selectionLabel` with the guest | Rely on the default "Select this row" |
| Show a skeleton while rows load        | Pass `data={[]}` while loading        |
| Keep one `density` across a screen     | Mix densities in adjacent grids       |

## Gaps

- No loading or error state, no pagination, no virtualization yet.
- Row clicks are not supported; only the checkbox selects.

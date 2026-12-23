# Table

A read-only table of rows with optional column sorting.

## When to use

Rows to read and compare, sorted by column: a report, a rate sheet. Rows to select in bulk: [DataTable](DataTable.md). Label and value pairs about one record: [DataList](DataList.md). See the [decision tree](../decision-tree/index.md).

## Content

Column `header` is a short noun, sentence case ([component text](../content/component-text.md)). An actions column has an empty `header` and an `ariaLabel`, which renders as screen-reader text. `emptyMessage` says what is missing and what to do; the default is the localized "no data" text.

## States

Default, hover, focus and sorted are shown. A sorted header shows an arrow. Empty shows `emptyMessage` in one full-width row. No selected, loading or error state: the caller supplies a skeleton or alert.

## Accessibility

- Native `table` with `thead`, `tbody` and `columnheader` cells. Name it with `caption` (visible, or screen-reader-only via `captionHidden`), `aria-label`, or `aria-labelledby` (e.g. pointing to a heading above it).
- A sortable header is a button inside the `th`, with `aria-sort` set to ascending, descending or none.
- Keyboard: Enter or Space sorts the focused header; arrow keys scroll when the table overflows and is focused.
- Only an overflowing table becomes a tab stop, as a `group` named by the localized "scrollable content" text.
- Sorted state is shown by arrow and `aria-sort`, not colour alone.
- Empty header cells are never empty to assistive tech: use `ariaLabel`.

## Consistency

- One `density` per screen. `striped` for long lists only.
- Right-align numbers with `align: "right"`.
- Use `manualSort` with `sort` and `onSortChange` when the server sorts; rows then keep the order you pass.
- Choose [DataTable](DataTable.md) as soon as rows need selection; do not build checkboxes into `render`.

## Do and don't

| Do                                    | Don't                                  |
| ------------------------------------- | -------------------------------------- |
| Give an actions column an `ariaLabel` | Leave a header empty with no label     |
| Use `manualSort` for server sorting   | Re-sort already sorted server data     |
| Put a heading above the table         | Leave the table without a visible name |

## Gaps

- No loading or error state, no selection.

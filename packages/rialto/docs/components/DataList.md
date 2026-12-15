# DataList

A list of label and value pairs about one record.

## When to use

Facts about one thing: a guest's contact details, a booking summary. Many records with the same columns: [Table](Table.md) or [DataTable](DataTable.md). A single big number: [Stat](Stat.md). See the [decision tree](../decision-tree/index.md).

## Content

`label` is a short noun in sentence case, no trailing colon ([component text](../content/component-text.md)). `value` is the data; for an unknown value write a plain "Not provided", not a blank. Keep the order stable between records.

## States

Default only. No hover, focus, disabled, loading, error or empty state. With no `items` it renders an empty list; hide it or show [EmptyState](EmptyState.md).

## Accessibility

- A native `dl` with a `dt` and `dd` per pair, each pair wrapped in a `div`.
- No ARIA is added. Extra props land on the `dl`, so pass `aria-label` when the list needs a name.
- Keyboard, focus, announcements: none. It is not interactive.
- Interactive content in `value` (a link, a button) carries its own label.

## Consistency

- `horizontal` (the default) for wide panels, `vertical` for narrow columns or side sheets.
- `striped` only when there are many rows.
- Do not use for tabular data with several values per row.

## Do and don't

| Do                                   | Don't                                  |
| ------------------------------------ | -------------------------------------- |
| Keep labels short and parallel       | Write sentences as labels              |
| Show "Not provided" for missing data | Leave `value` empty                    |
| Use `vertical` in narrow panels      | Squeeze `horizontal` into a side sheet |

## Gaps

- Items are keyed by index, so reordering does not preserve state in `value` children.

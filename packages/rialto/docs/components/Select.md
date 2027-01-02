# Select

Pick one value from a fixed list, in a listbox popup.

## When to use

A short fixed list (roughly 3 to 15 options). Fewer than 4 and always visible: SegmentedControl. Searchable or long: Combobox or Autocomplete. A list of actions, not values: [DropdownMenu](DropdownMenu.md). See the [decision tree](../decision-tree/index.md).

## Content

Noun-phrase label; option labels parallel and short. `placeholder` is a prompt such as `Choose a table`, not the label ([component text](../content/component-text.md)).

## States

Default, hover, focus, open, disabled (`disabledReason`), error (`error` plus hint), required or optional marker, per-option `disabled`. Controlled (`value` and `onChange`) or uncontrolled (`defaultValue`, or neither). `value` wins when both are set.

## Accessibility

- Trigger is `role="combobox"` with `aria-haspopup="listbox"`, `aria-expanded`, `aria-controls` and `aria-activedescendant`; the popup is `role="listbox"` with `role="option"` and `aria-selected`.
- Name: `label`, `aria-label` or `aria-labelledby` (lint rule `mbe-local/require-accessible-field-label`).
- Keyboard (from JSDoc): Enter, Space, ArrowDown or ArrowUp open; arrows move; Home and End jump; Enter or Space picks; Escape closes; Tab closes and moves on; printable characters jump to a matching option.
- Type-ahead needs `textValue` when an option `label` is a node.
- Error and hint wiring is shared with [Input](Input.md).

## Consistency

Same label, hint, error and disabled-reason slots as Input. Height follows `size` (`sm`/`md`/`lg`, ADR-108); default `md`. Option `label` is a `ReactNode` but keep it text, so type-ahead works.

## Do and don't

| Do                                                                   | Don't                                           |
| -------------------------------------------------------------------- | ----------------------------------------------- |
| `<Select label="Country" options={opts} value={v} onChange={set} />` | A native `<select>` (none in hospitality today) |
| `{ value: "us", label: <Flag />, textValue: "United States" }`       | A node `label` with no `textValue`              |

## Gaps

None found.

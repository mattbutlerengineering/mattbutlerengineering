# Combobox

An editable, filterable list that must end on one of its options, or several as chips.

## When to use

A long or searchable list where the value must come from the list (guest, table, tag from a set). Free text that need not match: [Autocomplete](Autocomplete.md). A short list: [Select](Select.md). See the [decision tree](../decision-tree/index.md).

## Content

Noun-phrase `label`; `placeholder` is a prompt, not the label. `loadingText` and `emptyText` override the locale defaults. See [component text](../content/component-text.md).

## States

Default, focus, open, loading (a status row), empty (`emptyText`), disabled, error (`error` plus `hint`), required or optional marker, per-option `disabled`. Single mode uses `value` and `onChange`; `multiple` uses `values` and `onValuesChange` (the other pair is ignored).

## Accessibility

- The text field is `role="combobox"` with `aria-expanded`, `aria-controls`, `aria-activedescendant`, `aria-autocomplete="list"`, `aria-haspopup="listbox"`, `aria-required` and `aria-invalid`. The popup is a `role="listbox"` of `role="option"` with `aria-selected`, plus `aria-multiselectable` for `multiple`.
- Keyboard (from JSDoc): ArrowDown and ArrowUp open, then move; Home and End jump while open; Enter picks the highlighted option; Escape closes and drops the typed text; Backspace on empty text removes the last chip in `multiple`; Tab closes and moves on. Focus stays on the text field.
- A polite live region announces results, loading and empty states.
- Chip remove buttons have an accessible name and are not tab stops.
- Name: `label`, or `aria-label` when no visible `label` is rendered (applied to both the combobox input and the listbox popup). When both are omitted, the listbox popup falls back to `placeholder`. Error and hint wiring is shared with [Input](Input.md).
- Touch: under `@media (pointer: coarse)`, `.control` and `.option` enforce a 44px `min-block-size` floor (ADR-054) without altering desktop density.

## Consistency

Filtering is a case-insensitive label substring match; set `filter={false}` and pass already-filtered `options` for server-side search (with `inputValue` and `onInputChange`). Works as a child of [FormField](FormField.md).

## Do and don't

| Do                                                                      | Don't                                     |
| ----------------------------------------------------------------------- | ----------------------------------------- |
| `<Combobox label="Guest" options={opts} value={id} onChange={setId} />` | Combobox for free text (use Autocomplete) |
| `loading` while an async search runs                                    | `value` with `multiple` (it is ignored)   |

## Gaps

- No `disabledReason`, unlike [Select](Select.md) and [Input](Input.md).

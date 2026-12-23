# Autocomplete

A text field that suggests matches while typing and also accepts free text.

## When to use

A field where suggestions help but any text is valid (a street, a note). A value that must come from the list: [Combobox](Combobox.md) or [Select](Select.md). See the [decision tree](../decision-tree/index.md).

## Content

Noun-phrase `label`; suggestions are short `label` strings; `emptyText` overrides the locale "no options" message. See [component text](../content/component-text.md).

## States

Default, focus, open, empty, disabled (`disabledReason` shows a lock and tooltip), error (`error` plus `hint`), optional marker (`showOptional`; with `required` only the required mark shows). Native input props are forwarded.

## Accessibility

- The input is `role="combobox"` with `aria-expanded`, `aria-controls`, `aria-activedescendant`, `aria-autocomplete="list"` and `aria-invalid`; the list is `role="listbox"` named by the label (or `aria-label`).
- Keyboard (from JSDoc): ArrowDown and ArrowUp open, then move, wrapping; Enter picks the highlighted suggestion; Escape closes; Tab closes and moves on. Focus stays on the field.
- A polite live region announces the matching result count while the popup is open (and clears when closed).
- With `error`, the hint renders as `role="alert"`.
- Reduced motion: the popup follows the motion preset.
- Touch: under `@media (pointer: coarse)`, `.input` and `.option` enforce a 44px `min-block-size` floor (ADR-054) without altering desktop density.

## Consistency

`onChange` reports the text; `onSelect` reports the chosen option. Filtering is a case-insensitive label substring match, inside the component. Same label and hint slots as [Input](Input.md).

## Do and don't

| Do                                                                         | Don't                                         |
| -------------------------------------------------------------------------- | --------------------------------------------- |
| `<Autocomplete label="Street" options={opts} value={v} onChange={setV} />` | Autocomplete when the value must be an option |
| `onSelect` to fill related fields                                          | Relying on `onChange` alone to learn the pick |

## Gaps

- No async loading state and no way to turn the built-in filter off (Combobox has `loading` and `filter`).

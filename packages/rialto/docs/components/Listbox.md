# Listbox

An always-visible list of options to pick one or several from.

## When to use

A short list that stays on screen as a panel (choose a section, pick days). A compact form field: [Select](Select.md) or [Combobox](Combobox.md). A list of actions: [DropdownMenu](DropdownMenu.md). See the [decision tree](../decision-tree/index.md).

## Content

Each option has a short plain-text `label`, in a sensible order. When `options` is empty, the locale `noOptions` message shows ([component text](../content/component-text.md)).

## States

Default, focus (the list), active option, selected, disabled option, empty. Controlled (`value`) or uncontrolled (`defaultValue`); `value` wins when both are set. `multiple` makes the value a string array.

## Accessibility

- `role="listbox"` with one tab stop; focus stays on the list and `aria-activedescendant` tracks the active option. Options are `role="option"` with `aria-selected`, and `aria-disabled` for disabled ones. `aria-multiselectable` is set with `multiple`.
- Name: pass `aria-label` or `aria-labelledby`; props are forwarded to the list.
- Keyboard (from JSDoc): ArrowDown and ArrowUp move (single select selects as it goes); Shift with arrows extends a multiple selection; Home and End jump; Space selects or toggles; Ctrl or Cmd with A selects all when multiple; printable characters jump to a match.
- The active option scrolls into view.
- Reduced motion, announcements: none.

## Consistency

Option shape matches [Select](Select.md): `value`, `label`, `disabled`. Keep labels text only, because type-ahead matches the label.

## Do and don't

| Do                                                                           | Don't                                |
| ---------------------------------------------------------------------------- | ------------------------------------ |
| `<Listbox aria-label="Section" options={opts} onValueChange={setSection} />` | An unnamed Listbox                   |
| `multiple` with a visible selection count nearby                             | A Listbox for a long searchable list |

## Gaps

- No `label`, `hint` or `error` props, so it has no field chrome; the caller names it with `aria-label`.
- Option rows have only padding, no 44px minimum height rule found in its CSS (ADR-054 covers Button, Input, IconButton).
- No announcement when the selection changes; screen readers rely on `aria-selected`.

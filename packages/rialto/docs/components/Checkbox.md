# Checkbox

A yes or no choice, or one of several independent choices.

## When to use

Independent options and agreements. One of several exclusive options: Radio. An immediate on or off setting: Toggle. See the [decision tree](../decision-tree/index.md).

## Content

Label is a noun phrase or a statement the user agrees to, written so checked means yes. Optional `description` below it. See [component text](../content/component-text.md).

## States

Default, hover, focus, checked, unchecked, indeterminate (`indeterminate`, for a parent of partly selected children), disabled (`disabledReason`), required, invalid (`aria-invalid`).

## Accessibility

- A native checkbox inside a `<label>`; the whole label is the click target.
- `indeterminate` sets the DOM `indeterminate` property and `data-indeterminate`, so assistive tech reports "mixed".
- `description` is linked with `aria-describedby`; pass your own error text id through `aria-describedby` and set `aria-invalid`.
- `required` sets `required` and `aria-required`.
- The check mark is `aria-hidden`; state comes from the native input, not from colour.
- Reduced motion: the spring animation follows the motion preset.

## Consistency

`label` is required by the type. Keep the label to the right of the box. See [forms](../patterns/forms.md) for groups.

## Do and don't

| Do                                                                            | Don't                             |
| ----------------------------------------------------------------------------- | --------------------------------- |
| `<Checkbox label="Select all" indeterminate description="3 of 5 selected" />` | A custom div styled as a checkbox |
| `<Checkbox label="Accept terms" aria-invalid aria-describedby={errId} />`     | An error shown only in red        |

## Gaps

- No 44px touch floor rule found in its CSS (ADR-054 covers Button, Input, IconButton).
- No built-in error text slot; callers must wire `aria-describedby` themselves.

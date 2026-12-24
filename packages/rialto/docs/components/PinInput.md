# PinInput

A fixed-length code, one cell per character, for PINs and one-time codes.

## When to use

A short code of known length: verification code, door PIN. Free text or a variable length: [Input](Input.md). See the [decision tree](../decision-tree/index.md).

## Content

Label says what the code is and where it came from: `Verification code`. Use `hint` for help or the error text ([component text](../content/component-text.md)). `showOptional` adds "(optional)".

## States

Default, focus (per cell), filled, complete, error (`error` plus `hint`), disabled (`disabledReason` shows a lock and tooltip), required marker, optional marker (`showOptional`), masked (`mask`). Works controlled (`value`, `onChange`) or uncontrolled.

## Accessibility

- Cells sit in a `role="group"` named by the label (`aria-labelledby`); each cell has `aria-label` "digit N of length" from the locale messages.
- Cells use `autoComplete="one-time-code"` and `inputMode` numeric or text, so phones offer the SMS code.
- Keyboard (from JSDoc): ArrowLeft and ArrowRight move between cells; Backspace clears the cell, or the one before when already empty. Typing advances focus; pasting fills the cells and a non-matching character is rejected.
- `error` sets `aria-invalid` on every cell, and the hint is a `role="alert"`. `required` sets `aria-required`.
- A polite status region announces when all cells are filled; `onComplete` fires once with the full value.
- Reduced motion: the pop animation follows the motion preset.
- On coarse pointers (`@media (pointer: coarse)`), cells enforce `min-block-size: 44px` and `.sm .cell` expands to 44px while preserving `min-width: 0` so narrow cards do not overflow (ADR-054).

## Consistency

Sizes `sm`, `md`, `lg`; `type` is `numeric` (default) or `alphanumeric`. Cells are 48px wide. Match the error and hint slot of [Input](Input.md).

## Do and don't

| Do                                                                      | Don't                                    |
| ----------------------------------------------------------------------- | ---------------------------------------- |
| `<PinInput label="Verification code" length={6} onComplete={verify} />` | A PinInput for a variable-length value   |
| `mask` for a PIN that is secret                                         | `mask` on a code the user must read back |

## Gaps

- No error slot separate from `hint`: the hint text is the error message when `error` is set.

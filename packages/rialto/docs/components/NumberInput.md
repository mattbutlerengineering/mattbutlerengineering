# NumberInput

A numeric field with minus and plus steppers and hold-to-repeat.

## When to use

A count or amount someone nudges or types (party size, quantity, price). A rough value by position: Slider. A free text field: [Input](Input.md). See the [decision tree](../decision-tree/index.md).

## Content

Noun-phrase `label`; `hint` for the range or unit (`1 to 12 guests`). `showOptional` adds "(optional)". See [component text](../content/component-text.md).

## States

Default, hover, focus, disabled (`disabledReason` shows a lock and tooltip), read-only, error (`error` plus `hint`), a stepper disabled at `min` or `max`. It is always controlled: `value` and `onChange` are required.

## Accessibility

- The field is `type="text"` with `role="spinbutton"`, `aria-valuenow`, `aria-valuemin` / `aria-valuemax` when set, and `inputMode` numeric for whole-number steps and decimal for fractional steps.
- The steppers are `type="button"` with `aria-label` from the locale messages (decrease, increase) and are not tab stops (`tabIndex=-1`).
- Keyboard (from JSDoc): ArrowUp and ArrowDown step the value.
- `onChange` fires on commit (blur), a stepper press or an arrow key, not for each keystroke; typed text is snapped to the `step` grid and clamped to `min` and `max`.
- Hold-to-repeat starts after 400ms and repeats every 80ms.
- Error and hint wiring follows [Input](Input.md).
- On coarse pointers (`@media (pointer: coarse)`), `.control`, `.stepper`, and `.small .stepper` enforce a 44px minimum target floor across all sizes (ADR-054).
- When a typed value is clamped to `min`/`max` or snapped to `step` on blur, a visually hidden polite live region (`role="status"`, `aria-live="polite"`) announces the adjusted value using the locale's `valueAdjusted` message.

## Consistency

Sizes `small`, `default`, `large`; the `large` stepper is 44px wide. Use a fractional `step` (such as `0.5`) to keep decimals, otherwise values snap to whole numbers.

## Do and don't

| Do                                                                              | Don't                                  |
| ------------------------------------------------------------------------------- | -------------------------------------- |
| `<NumberInput label="Party size" value={n} onChange={setN} min={1} max={12} />` | A NumberInput for a phone number or ID |
| `step={0.5}` for a price in halves                                              | Expecting each keystroke in `onChange` |

## Gaps

- The steppers are not keyboard reachable; only the arrow keys step.

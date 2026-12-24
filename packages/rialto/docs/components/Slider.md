# Slider

Pick one number from a continuous or stepped range by dragging or keying.

## When to use

A rough value in a range where the exact number matters less than the position (volume, a spend cap). An exact number someone types: [NumberInput](NumberInput.md). A few named options: SegmentedControl. See the [decision tree](../decision-tree/index.md).

## Content

Short noun label; `showValue` shows the current value beside it, and `formatValue` adds units (`60%`, `$25`). See [component text](../content/component-text.md).

## States

Default, hover, focus, dragging (knob `data-dragging`), error (`error` plus `hint`), required marker, optional marker (`showOptional`), disabled (`disabledReason` shows a lock and tooltip). Controlled (`value` and `onChange`) or uncontrolled (`defaultValue`). No loading state.

## Accessibility

- A visually hidden `<input type="range">` carries the semantics, with `aria-valuemin`, `aria-valuemax`, `aria-valuenow` and `aria-valuetext` (from `formatValue`).
- Name: `<label htmlFor>` from `label` (or `aria-label` when supplied). With neither the slider has no name.
- Error, hint, `id`, `name`, `required`, and `showOptional` wiring follows [Input](Input.md) and works with [Form](Form.md) / `FormField` via `useField`.
- Keyboard (from JSDoc): arrow keys change the value by one step (`ArrowLeft` and `ArrowRight` mirror in RTL; `ArrowUp` and `ArrowDown` always increment and decrement); Home and End jump to min and max; PageUp and PageDown change it by a larger step.
- The knob and track are pointer-only; drag uses pointer capture, mirrors horizontally in RTL, and ignores zero-width tracks.
- Reduced motion: the knob spring follows the motion preset; while dragging it has no transition.
- Announcements: none beyond the native range value change.
- Touch: under `@media (pointer: coarse)`, `.trackArea` enforces a 44px `min-block-size` floor (ADR-054) without altering desktop density.

## Consistency

Defaults come from the props `min`, `max`, `step`. Pair with `showValue` so the number is visible, not only a position. Disabled elements have no motion.

## Do and don't

| Do                                                                  | Don't                                   |
| ------------------------------------------------------------------- | --------------------------------------- |
| `<Slider label="Volume" value={v} onChange={setV} showValue />`     | A slider for a value that must be exact |
| `formatValue={(v) => `${v}%`}` so `aria-valuetext` carries the unit | A slider with no label or `aria-label`  |

## Gaps

- No two-thumb range mode.

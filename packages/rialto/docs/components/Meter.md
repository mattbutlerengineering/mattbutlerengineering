# Meter

A bar showing where a measured value sits inside a known range, such as capacity used or a score.

## When to use

A level inside a range: seats filled, budget used, a rating. Task completion over time: [Progress](Progress.md). A single on/off or health dot: [StatusLED](StatusLED.md). Pass `value={null}` when there is no data, so the meter reads as unknown and not as zero.

## Content

`label` names what is measured ("Seats filled"), not the number. `showValue` shows the number; say the unit in the label. See [component text](../content/component-text.md).

## States

`variant` `default`, `accent`, `success`, `error`; sizes `sm`, `md`. `value={null}` (or any non-finite number such as `NaN`, `Infinity`, or `-Infinity`) is the no-data state: the fill is empty and the role changes to `progressbar` without `aria-valuenow`. Non-finite `min` / `max` bounds fall back to `0` / `100`. Hover, focus, disabled, loading and empty-with-copy do not apply.

## Accessibility

- `role="meter"` with `aria-valuenow`, `aria-valuemin` (`min`, default 0) and `aria-valuemax` (`max`); `aria-label` comes from `label`.
- No data: `role="progressbar"` with `aria-valuenow` omitted, which announces as indeterminate. A literal zero would announce a definite 0.
- Colour is a second cue only: a `success` or `error` fill must be backed by the label or a nearby message.
- Reduced motion: the fill snaps instead of easing.
- Keyboard, focus and touch target: none, not interactive.

## Consistency

Pick `variant` by meaning (`error` when over a limit, `success` when healthy), not by taste. Values outside `min`..`max` should be clamped by the caller. Do not use Meter for percent-complete; the roles differ.

## Do and don't

| Do                                                   | Don't                                       |
| ---------------------------------------------------- | ------------------------------------------- |
| `<Meter value={42} max={60} label="Seats filled" />` | `<Meter value={0} />` when you have no data |
| `<Meter value={null} label="Seats filled" />`        | Show `error` colour with no text saying why |

## Gaps

None found.

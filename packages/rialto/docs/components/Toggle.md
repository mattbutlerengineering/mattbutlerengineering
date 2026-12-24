# Toggle

An on or off setting that takes effect immediately.

## When to use

A setting that applies as soon as it flips (notifications on, table open). A choice submitted with a form, or an agreement: [Checkbox](Checkbox.md). Two or three exclusive views: SegmentedControl. See the [decision tree](../decision-tree/index.md).

## Content

Label names the setting, not the action: `Online booking`, not `Turn on online booking`. On means the thing named is active. See [component text](../content/component-text.md).

## States

Default, hover (unchecked track only), focus, on, off, error (`error` plus `hint`, or `aria-invalid`), disabled (`disabledReason` shows a lock and a tooltip). No loading state; the caller disables it while saving.

## Accessibility

- A native checkbox with `role="switch"`; the visual track is `aria-hidden`.
- `label` is the accessible name. Without `label` the switch has no name unless you pass `aria-label` (it is forwarded to the input).
- Keyboard (from JSDoc): Space turns it on or off.
- `aria-checked` mirrors the switch state in both controlled and uncontrolled modes.
- `hint` and `error` wire `aria-invalid`, `aria-describedby` (merging any external `aria-describedby`), and `role="alert"` announcements via `useField`.
- The knob moves toward the end edge, and flips in right-to-left layouts.
- Reduced motion: the knob follows the motion preset spring.
- Announcements: none beyond the native switch state change.
- Touch: under `@media (pointer: coarse)`, `.wrapper` enforces 44px `min-inline-size` and `min-block-size` floors (ADR-054) without altering desktop density.

## Consistency

Track is 44px by 24px. Keep the label to the right. Use `onCheckedChange` for the boolean; the forwarded input props are for attributes such as `name` and `aria-*`.

## Do and don't

| Do                                                                     | Don't                                  |
| ---------------------------------------------------------------------- | -------------------------------------- |
| `<Toggle label="Online booking" checked={on} onCheckedChange={set} />` | A toggle inside a form that needs Save |
| `<Toggle label="Waitlist" disabled disabledReason="Needs Pro plan" />` | A disabled toggle with no reason       |

## Gaps

None found.

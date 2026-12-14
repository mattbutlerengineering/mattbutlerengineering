# DisabledTooltip

Wraps a disabled control and says why it is disabled, on hover or keyboard focus.

## When to use

Any control a user cannot use right now, where the reason helps ("Select a table first"). An enabled control with a hint: [Tooltip](Tooltip.md). A rule that blocks a whole form: an [Alert](Alert.md) above it. It renders nothing extra unless both `disabled` and `disabledReason` are set.

## Content

`disabledReason` says what to do to enable it, in one short sentence ([component text](../content/component-text.md)). Not "Disabled" or "Not allowed".

## States

`disabled` plus `disabledReason`: the reason shows in a [Tooltip](Tooltip.md). Otherwise it renders its children untouched. `disabledReason` without `disabled` shows no tooltip. The control itself stays disabled.

## Accessibility

- A control that can take focus while disabled (`aria-disabled`) gets the reason as its description.
- A natively `disabled` control cannot be focused, so the wrapper becomes the tab stop and carries the reason.
- Keyboard: Tab reaches the control or wrapper and shows the reason; Escape hides it.
- Touch has no hover, so the reason is not visible on touch. If it matters, say it in visible text.
- Reduced motion follows the Tooltip.

## Consistency

Prefer `aria-disabled` on a [Button](Button.md) when the reason matters, so the control stays in the tab order; guard the click handler yourself. Do not use it for hints on enabled controls.

## Do and don't

| Do                                                                 | Don't                                |
| ------------------------------------------------------------------ | ------------------------------------ |
| `<DisabledTooltip disabled disabledReason="Select a table first">` | A vague reason such as "Unavailable" |
| Show the reason in text too when it is needed to proceed           | Hide the only explanation in a hover |

## Gaps

- The reason is not visible on touch devices.

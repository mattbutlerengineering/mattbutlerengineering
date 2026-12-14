# StatusLED

A small glowing dot that shows a state at a glance, used inside Avatars, MasterOverride and dashboard telltales.

## When to use

A state that has a few named values (live, warning, off). With a `label` it is an image with a name; without one it is decoration next to text that already says the state. A level in a range: [Meter](Meter.md). A word-sized status chip: [Badge](Badge.md) or [Tag](Tag.md).

## Content

`label` is the state in words ("Online", "Printer offline"), not the colour. Skip `label` only when adjacent text says the same thing.

## States

`variant` `success`, `warning`, `danger`, `accent`, `neutral` (default), `off`. `pulse` adds a slow breathing glow. Sizes `xs`, `sm`, `md`, `lg`, `xl`, or any number (px) or CSS length. Interactive states, loading and empty do not apply.

## Accessibility

- With `label`: `role="img"` and `aria-label`. Without: `role="presentation"` and `aria-hidden`.
- Colour is the only visual cue. Always pair it with text or a `label`; never let red versus green carry the meaning alone.
- `pulse` is decorative motion and is off under `prefers-reduced-motion`; keep it off for anything that must not distract.
- Keyboard, focus and touch target: none, not interactive. Put it inside a control, not as one.

## Consistency

Use the variant that matches the meaning (`danger` for failure, `warning` for attention, `success` for healthy). Prefer a size preset over a custom size so dots line up across screens.

## Do and don't

| Do                                                       | Don't                                |
| -------------------------------------------------------- | ------------------------------------ |
| `<StatusLED variant="success" label="Printer online" />` | A bare red or green dot with no text |
| Pair an unlabelled LED with visible text                 | Make the LED clickable               |

## Gaps

- No non-colour cue (shape or icon) distinguishes variants, so it relies on `label` or neighbouring text for colour-blind users.

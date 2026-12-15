# Text

Typography for body copy, captions, labels and display lines, set from the Rialto type scale.

## When to use

Any text that is not a heading: a paragraph, a timestamp, a small label. A title in the outline: [Heading](Heading.md). A field's name: [FormField](FormField.md) `label`. See the [decision tree](../decision-tree/index.md).

## Content

Follow the [component text limits](../content/component-text.md). `truncate` hides overflow behind an ellipsis, so keep the important words first.

## States

Static. No hover, focus, disabled, loading, error or empty state.

## Accessibility

- Default element by `variant`: `body`, `caption` and `display` render `p`; `detail` and `label` render `span`. Override with `as`.
- Do not use `display` or `as="p"` to fake a heading; use [Heading](Heading.md).
- `color` (`primary`, `secondary`, `tertiary`, `accent`, `success`, `warning`, `error`, `on-accent`) sets the role. `error` and `success` must be backed by words or an icon, not colour alone.
- Keyboard, touch target and reduced motion: none.

## Consistency

- `variant` is `body` (default), `caption`, `detail`, `label` or `display`; `align` is `left`, `center` or `right`.
- `mono` is for codes, times and amounts that must line up, such as a confirmation code.
- Use `secondary` and `tertiary` for supporting text; keep one `primary` line per block.

## Do and don't

| Do                                                                   | Don't                                           |
| -------------------------------------------------------------------- | ----------------------------------------------- |
| `<Text variant="caption" color="secondary">Updated 3 min ago</Text>` | Pick `color="error"` as the only error cue      |
| `<Text mono>R-48213</Text>` for a confirmation code                  | Style a title with `display` instead of Heading |
| `truncate` on a one-line guest name in a list                        | `truncate` on text the guest must read in full  |

## Gaps

- A truncated line has no built-in tooltip or full-text fallback; the caller adds one.

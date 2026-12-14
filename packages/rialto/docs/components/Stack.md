# Stack

A flex container that spaces its children from the Rialto gap tokens, in a column or a row.

## When to use

Any run of siblings that need even spacing: a form's fields, a toolbar's buttons, a card's rows. A two-dimensional grid or page-level structure: CSS Grid or the page layout directly. A rule between sections: [Divider](Divider.md). See the [decision tree](../decision-tree/index.md).

## Content

None. It holds no text of its own.

## States

Static. It has no hover, focus, disabled, loading, error or empty state.

## Accessibility

- Renders a `div` by default; pass `as` for a real landmark or list element (`ul`, `nav`, `section`). It adds no role of its own.
- Reading order is DOM order. `direction="row"` does not reorder the DOM, so write children in the order they should be read.
- Keyboard, focus, touch target and reduced motion: none; children own them.

## Consistency

- `direction` is `column` (default) or `row`. `gap` is `2xs` to `3xl`, mapped to `--rialto-space-*`; use the token, not a margin on a child.
- `align` is `start`, `center`, `end`, `stretch` or `baseline`; `justify` is `start`, `center`, `end` or `between`. `wrap` is off by default; turn it on for chip and button rows that must fit a phone.
- Use `as="ul"` with `li` children for a list, so assistive technology announces the count.

## Do and don't

| Do                                                           | Don't                                           |
| ------------------------------------------------------------ | ----------------------------------------------- |
| `<Stack gap="md">` around a form's fields                    | Add `margin-bottom` to each child               |
| `<Stack direction="row" gap="sm" wrap>` for a row of buttons | Fix a phone overflow with a fixed width         |
| `<Stack as="ul" gap="xs">` for a list of items               | Reorder with CSS `order` to change reading flow |

## Gaps

- No responsive `direction`; the caller switches it with its own breakpoint logic.

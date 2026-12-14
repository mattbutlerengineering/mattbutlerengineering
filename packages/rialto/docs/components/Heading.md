# Heading

The page's headings, `h1` to `h6`, with the visual size set apart from the outline level.

## When to use

Every title in a screen: the page title, a section, a panel. A line that only looks like a title and is not part of the outline: [Text](Text.md). A card's title: pass `title` to [Card](Card.md), which renders a Heading for you. See the [decision tree](../decision-tree/index.md).

## Content

Sentence case, short, and unique within its page ([component text](../content/component-text.md)). Name the content under it, not the action ("Tonight's reservations", not "Click to see reservations").

## States

Static. `truncate` cuts a single line with an ellipsis; the full text stays in the DOM. No hover, focus, disabled, loading, error or empty state.

## Accessibility

- Renders `h1` to `h6` from `level` (default 2). Use one `h1` per page and do not skip levels.
- `size` (1 to 6) changes only the look. Set `level` for the outline and `size` for the weight.
- `as="div"` removes it from the outline; use it only for a title that is not a heading.
- Colour: `color` follows the text roles. Keep contrast with the surface; do not use `color` alone to mean error.
- Keyboard, touch target and reduced motion: none.

## Consistency

- Uses the display font, tight leading and tracking, matching `Text variant="display"`.
- Prefer the default `size` (equal to `level`). Use `size` only when the outline and the look must differ.
- `align` is `left`, `center` or `right`; left is the default for venue screens.

## Do and don't

| Do                                                        | Don't                                         |
| --------------------------------------------------------- | --------------------------------------------- |
| `<Heading level={1}>Reservations</Heading>`               | Pick a level for its size                     |
| `<Heading level={2} size={1}>` for a large section opener | Use two `h1` on one page                      |
| Nest `h3` under `h2`                                      | Skip from `h2` to `h5` to get a smaller title |

## Gaps

- No check that a page has exactly one `h1` or that levels do not skip; the caller owns the outline.

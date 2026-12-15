# Divider

A thin rule that separates sections, with an optional centred label.

## When to use

Two groups of content that need a visible break, or an "Or" between two sign-in routes. Spacing alone is enough between most blocks: use [Stack](Stack.md) `gap`. A titled group: a heading, or [Card](Card.md) with `title`. See the [decision tree](../decision-tree/index.md).

## Content

`label` is one short word or phrase, such as "Or" ([component text](../content/component-text.md)). Do not put a sentence in it.

## States

Static. It has no hover, focus, disabled, loading, error or empty state.

## Accessibility

- `role="separator"` with `aria-orientation` set to `orientation`.
- The `label` is plain text inside the separator; it is not the separator's accessible name.
- Not focusable. Keyboard, touch target and reduced motion: none.
- The rule is a visual cue only; do not rely on it to carry meaning that the headings do not.

## Consistency

- `orientation` is `horizontal` (default) or `vertical`. `spacing` is `compact`, `default` or `spacious`.
- `accent` draws the gold gradient. Use it for one emphasis per screen, not on every rule.
- Use a vertical Divider only between inline items in a row.

## Do and don't

| Do                                                                      | Don't                                       |
| ----------------------------------------------------------------------- | ------------------------------------------- |
| `<Divider label="Or" />` between two sign-in options                    | Put a Divider between every list row        |
| `<Divider orientation="vertical" spacing="compact" />` in a toolbar row | Use `accent` on several rules on one screen |
| Pair it with a heading when the groups need names                       | Use it as the only cue that sections differ |

## Gaps

- The label is not exposed as the separator's name, so a screen reader may read it as plain text next to the separator.

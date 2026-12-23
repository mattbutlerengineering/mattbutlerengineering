# Tag

A compact label that can be selected, clicked or removed.

## When to use

Filters, categories and chosen values the user can add or remove. A read-only status: [Badge](Badge.md). Several exclusive views: SegmentedControl or Tabs.

## Content

One or two words, sentence case. The remove button's name is built from the Tag text (`Remove <text>`), so the text must be meaningful alone ([accessibility of text](../content/accessibility.md)). Pass `removeLabel` to override it when the visible text is abbreviated or needs more context.

## States

Variants `default`, `accent`, `success`, `error`, `selected` (gold fill), static, clickable (`onClick`), dismissible (`dismissible`, `onDismiss`), with `icon`. `AnimatedTag` inside `TagGroup` animates add and remove.

## Accessibility

- With `onClick` it renders a real `<button>`; otherwise a static `<span>`.
- `selected` set (true or false) adds `aria-pressed`; leave it undefined for a non-toggle Tag.
- Dismissible renders a sibling remove `<button>`, not a nested one, with a localized `aria-label` naming the Tag (`removeLabel` overrides it; non-string children fall back to `title` or the localized `"Dismiss"` label rather than `String(children)`). Enter or Space remove it.
- After removal, focus moves to a neighbouring tag or the group.
- A selected state is also visible as fill; do not rely on colour alone for variants.

## Consistency

Use `variant` for meaning, `selected` for state. Do not make a status out of a Tag. Wrap lists of removable tags in `TagGroup`.

## Do and don't

| Do                                                 | Don't                                             |
| -------------------------------------------------- | ------------------------------------------------- |
| `<Tag selected={on} onClick={toggle}>Vegan</Tag>`  | `selected` on a Tag with no `onClick`             |
| `<Tag dismissible onDismiss={remove}>Window</Tag>` | A Tag that looks like a Button but has no handler |

## Gaps

None found.

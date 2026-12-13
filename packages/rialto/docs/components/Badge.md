# Badge

A small read-only label for a status, count or category.

## When to use

Status words and counts next to something (`Confirmed`, `3`). Something the user can toggle or remove: [Tag](Tag.md). A live indicator light: StatusLED.

## Content

One word from the [status vocabulary](../content/vocabulary.md), one or two words at most ([component text](../content/component-text.md)). The word carries the status; never colour alone.

## States

Variants `neutral` (default), `accent`, `success`, `warning`, `error`; sizes `sm` and `md`; optional leading `dot`. Static: no hover, focus or disabled.

## Accessibility

- A plain `<span>`: no role, no live region. A change in status is not announced.
- The `dot` is an empty `<span>` with no `aria-hidden`; it has no text, so it is silent.
- Because it is not interactive, no keyboard and no touch target apply.
- Colour: pair every variant with its word, as the [content guide](../content/accessibility.md) says.

## Consistency

Use the variant that matches the meaning (`success` for confirmed, `error` for cancelled or failed). Props pass through to the span, but the `color` prop is omitted from the type, so status colour comes from `variant` only (#10349). Hospitality has 26 files using it.

## Do and don't

| Do                                               | Don't                                          |
| ------------------------------------------------ | ---------------------------------------------- |
| `<Badge variant="success" dot>Confirmed</Badge>` | `<Badge variant="success" dot />` with no text |
| A status word from the vocabulary                | A Badge that is clickable                      |

## Gaps

- A status change on screen is not announced unless the caller opts in with `announce` (a polite live region). It is off by default so a Badge in a table row or a count that re-renders stays silent; no hospitality surface sets it yet.

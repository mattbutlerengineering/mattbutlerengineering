# Card

A surface that groups related content into one panel, with an optional title and subtitle.

## When to use

A guest summary, a booking, a settings group: content that belongs together on a page. A decision that interrupts: [Dialog](Dialog.md). A panel beside the page: [Drawer](Drawer.md). Plain grouping with no surface: [Stack](Stack.md). See the [decision tree](../decision-tree/index.md).

## Content

`title` names the group, four words or fewer; `subtitle` is one line of support ([component text](../content/component-text.md)). Leave both off when a heading inside already names it.

## States

Static by default. `interactive` marks a card that is clickable as a whole: it lifts on hover. `tilt` adds a hover tilt that follows the cursor and is off for `glass`. Loading, error and empty belong to the content; use [Skeleton](Skeleton.md) or [EmptyState](EmptyState.md) inside.

## Accessibility

- A plain `div`. It has no role, and is not focusable or clickable by itself.
- `title` renders a [Heading](Heading.md); set `headingLevel` (default 3) to fit the page outline.
- If the whole card is an action, put a real link or button inside; do not add `onClick` to the card alone.
- Under forced colours the identity edge is drawn in `CanvasText`.
- Reduced motion turns the tilt and the hover lift off.
- Touch target and keyboard: none; children own them.

## Consistency

- `variant` is `elevated` (default, shadow), `glass` (opaque, border and shine) or `flat` (no shadow). Use one variant per screen region.
- `identity` (`place-1` to `offering-3`, or `none`) paints the inline-start edge. Without it the card inherits the nearest `data-identity` scope.
- Do not nest a Card in a Card; use `flat` or a Divider for the inner group.

## Do and don't

| Do                                                           | Don't                                   |
| ------------------------------------------------------------ | --------------------------------------- |
| `<Card title="Tonight" headingLevel={2}>` under an `h1`      | Leave `headingLevel` at 3 under an `h1` |
| Put a [Button](Button.md) or link inside a clickable summary | Attach `onClick` to the Card `div`      |
| `identity="guest-1"` for guest cards across a screen         | Mix `elevated` and `glass` in one list  |

## Gaps

- No clickable or selectable card variant; the caller builds it from a link or button.

# Breadcrumb

A trail of links showing where the current page sits in a hierarchy.

## When to use

A page two or more levels deep, such as Guests, a guest, then a visit. Peer views of one page: [Tabs](Tabs.md). Primary movement between areas: `Navbar` or `GlobalNav`. A single level: skip it. See the [decision tree](../decision-tree/index.md).

## Content

`label` names the page as its own title does, one to three words ([component text](../content/component-text.md)). The last item is the current page: omit its `href`. Set `maxItems` (2 or more) to keep the first item, an ellipsis and the last items on narrow screens.

## States

Default, hover and focus on links; the last item shows as current and is not interactive. There is no disabled, loading, error or empty state.

## Accessibility

- A `nav` named "Breadcrumb" (localized) wrapping an ordered list. Passing `aria-labelledby` replaces that default name.
- The current page has `aria-current="page"` and is plain text, not a tab stop.
- Items with `href` render links; items with only `onClick` render buttons.
- Keyboard: Enter follows the focused crumb. Tab moves through crumbs in order.
- The separator and the ellipsis are `aria-hidden`, so a screen reader hears only the labels.
- Focus ring from `--rialto-shadow-focus`. Touch: links are at least 44 px tall under `(pointer: coarse)`. Announcements: none beyond native link behaviour. Reduced motion: no motion.

## Consistency

- Default separator is a chevron; pass `separator` only for a deliberate match with a surrounding system.
- Put it above the page title, once per page.
- `icon` is placed before the label; use it on the first crumb only.

## Do and don't

| Do                                 | Don't                                       |
| ---------------------------------- | ------------------------------------------- |
| Omit `href` on the last item       | Link the current page to itself             |
| `maxItems={3}` on small screens    | Let a long trail wrap onto several lines    |
| Use real `href`s for in-app routes | Use `onClick` only, which loses open-in-tab |

## Gaps

- The collapsed ellipsis is not interactive, so the hidden middle crumbs cannot be reached.

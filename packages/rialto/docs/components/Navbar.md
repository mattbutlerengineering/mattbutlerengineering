# Navbar

A vertical navigation panel with logo, search, signed-in user, a link tree and an optional footer.

## When to use

One primary navigation for an app shell that needs a link tree with nesting, search and the signed-in user in one place. A slimmer rail that collapses to icons: [Sidebar](Sidebar.md). A top bar with brand and global links: `GlobalNav` or `AppBar`. Peer panels inside a page: [Tabs](Tabs.md). Keep one primary navigation per screen. See the [decision tree](../decision-tree/index.md).

## Content

`label` on each link is a short noun phrase that matches the page title it opens ([component text](../content/component-text.md)). `badge` is a count, such as unread items; it is a number, not text. `search.placeholder` falls back to a localized default. Put the version or a sign-out button in `footer`, not in `links`. A link without `href` points to `#`: give every link an `href`.

## States

Default, hover and focus on links and the expand button. A link with `children` shows a chevron button and is open or closed; it starts closed. There is no disabled, loading, error or empty state, and no active-page state: the component does not mark the current page. The caller supplies `links`; an empty list renders an empty panel.

## Accessibility

- Root is a `nav` named by `label`, else the localized "Main navigation". A consumer `aria-labelledby` replaces the name.
- Links are native `a` elements. Keyboard: Tab moves through links in order; Enter follows the focused link.
- The expand button has `aria-expanded` and the localized name "Toggle submenu"; Enter or Space toggles it. `aria-controls` is set only while open.
- The search icon is `aria-hidden`. The search field is a text input named by its placeholder only; there is no `label`.
- The "Ctrl K" hint is text in a `kbd`. The component does not bind that shortcut.
- Chevron rotation uses the motion preset, which honours reduced motion.
- Announcements: none when a submenu opens or the search value changes.

## Consistency

- Nested links indent 16 px per level. Keep to two levels so the panel stays scannable.
- Use `icon` on every top-level link or on none; do not mix.
- Do not put a second `Navbar` and a [Sidebar](Sidebar.md) on the same screen.
- Below 768 px the panel takes the full width; plan a mobile layout around that.

## Do and don't

| Do                                        | Don't                                  |
| ----------------------------------------- | -------------------------------------- |
| Give every link an `href`                 | Leave `href` off and get a link to `#` |
| Pass `label` when a page has several navs | Rely on the default name for two navs  |
| Keep submenus to one level of `children`  | Nest three or more levels              |
| Put sign-out and version in `footer`      | Add them as links                      |
| Use `badge` for a count                   | Put words in `badge`                   |

## Gaps

- No active or current-page state: links never get `aria-current="page"`.
- The search input has no accessible name beyond its placeholder.
- The "Ctrl K" hint is shown but the shortcut is not wired.
- Opening a submenu is not announced beyond `aria-expanded`.

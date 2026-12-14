# AppBar

A sticky top bar with a brand slot on one side and an actions slot on the other.

## When to use

A slim header for an app or tool page that needs a logo and a few actions such as a theme toggle. Links to other apps on the site: [GlobalNav](GlobalNav.md). A header with search and a user menu: [Navbar](Navbar.md). A title band for one page: [PageHeader](PageHeader.md). Use one bar per page. See the [decision tree](../decision-tree/index.md).

## Content

`logo` is the brand mark or name. `actions` takes a few controls: an icon button, a theme toggle or one link. It has no navigation of its own, so it is not a menu ([component text](../content/component-text.md)). Each control in `actions` carries its own label.

## States

Always shown. It fades and slides in once on mount. No hover, disabled, loading, error or empty state of its own. With neither `logo` nor `actions` it renders an empty bar.

## Accessibility

- Root is a `header`, which is the `banner` landmark when it sits at page level. Use one per page.
- It is not a `nav`. If `actions` holds links to other pages, wrap them in a `nav` with an `aria-label`.
- Pass `aria-label` only when a second `header` exists on the page and the two need distinct names.
- Keyboard: no handlers of its own; Tab follows the order of `logo` then `actions`.
- Reduced motion: the entrance is dropped (`useMotionPreset().reduced`).
- Announcements, focus management: none.

## Consistency

- Keep `height` at the default `56px` so pages line up. It is a minimum: the bar grows when content wraps.
- Leave `glass` on. Turn it off only where the bar sits on a surface that is already elevated.
- Put the brand in `logo` and everything else in `actions`; do not put page titles in either ([PageHeader](PageHeader.md) owns titles).
- Do not stack an AppBar and a Navbar on one page.

## Do and don't

| Do                                      | Don't                                 |
| --------------------------------------- | ------------------------------------- |
| Put the brand in `logo`                 | Put the page title in `logo`          |
| Wrap link actions in a labelled `nav`   | Treat the bar as the navigation       |
| Keep `actions` to two or three controls | Fill `actions` with a row of links    |
| Keep `height` at the default            | Set a different height on each screen |

## Gaps

- Neither slot takes a landmark label, so link actions need your own `nav`.
- `height` is a free string, not a token.

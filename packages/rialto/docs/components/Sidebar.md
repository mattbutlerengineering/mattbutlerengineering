# Sidebar

A vertical navigation panel for the app's top-level sections that collapses to an icon rail.

## When to use

Top-level sections of the app, such as Dashboard, Guests, Settings, with the option to collapse. A panel with search, user block and nested links: [Navbar](Navbar.md). Panels inside one page: [Tabs](Tabs.md). Show the path to the page: [Breadcrumb](Breadcrumb.md). See the [decision tree](../decision-tree/index.md).

## Content

`label` is one or two words ([component text](../content/component-text.md)). Group related items with a `SidebarSection` and a short `label`; the heading hides when the rail is collapsed. An item with `href` renders a link; an item without renders a button that calls `onClick`.

## States

Default, hover and focus on items. `active` marks the current page with the accent highlight. `disabled` dims the item. The panel is expanded (240 px) or collapsed (56 px). There is no loading, error or empty state.

## Accessibility

- Root is a `nav` named "Sidebar navigation" (localized). A passed `aria-label` replaces it.
- The current item has `aria-current="page"`, on both links and buttons.
- A disabled link has `aria-disabled` and leaves the tab order; a disabled button is natively disabled.
- A section is a `role="group"` named by its visible heading; with no heading, or when collapsed, the group has no name.
- Keyboard: Tab moves through items; Enter follows a link; Enter or Space activates a button.
- The collapse toggle, when `onCollapse` is passed, is a button named "Collapse sidebar" or "Expand sidebar" by state with `aria-expanded` (`true` when expanded, `false` when collapsed). Its chevron is `aria-hidden`.
- Collapsed, labels fade out visually but stay in the DOM, so they remain the accessible name of each icon; each item also sets a native `title` attribute to `item.label` while collapsed so hovering an icon-only rail item shows its visible name.
- Reduced motion: width, layout and rotation animations are off when the user prefers reduced motion.

## Consistency

- Give every item an `icon` if any is collapsed to a rail; an item without one shows nothing when collapsed.
- Use `collapsed` as controlled state and keep it in the caller; the component does not remember it.
- One `active` item at a time.
- Pass `style.width` only for a deliberate override: the component sets 240 or 56 px.

## Do and don't

| Do                                    | Don't                                  |
| ------------------------------------- | -------------------------------------- |
| Give each item an `icon` for the rail | Leave the rail showing blank items     |
| Mark the current page with `active`   | Mark several items active              |
| Pass `onCollapse` and own `collapsed` | Expect the panel to remember its state |
| Group with short section labels       | Use long headings                      |
| Use `href` for navigation             | Use `onClick` buttons to navigate      |

## Gaps

- A sidebar with no `onCollapse` cannot be collapsed by the user.

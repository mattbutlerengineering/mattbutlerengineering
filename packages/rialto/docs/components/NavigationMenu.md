# NavigationMenu

A horizontal bar of links where some items open a dropdown of nested links.

## When to use

Top-level site navigation with a few groups, such as Docs with Getting Started and Reference beneath it. Links between the apps on this site: [GlobalNav](GlobalNav.md). Navigation for app sections: [Sidebar](Sidebar.md). A list of actions rather than links: [DropdownMenu](DropdownMenu.md). Panels inside one page: [Tabs](Tabs.md). See the [decision tree](../decision-tree/index.md).

## Content

Each `NavItem` has a `label` and either an `href` or `children`. When `children` has at least one entry the `href` is ignored, and that item becomes a trigger, not a link. Labels are nouns, one or two words, and unique across the bar because the label is the item key ([component text](../content/component-text.md)). Keep each dropdown to a short list; nest one level only.

## States

- Default, hover and focus on every item.
- A trigger is open or closed. It opens on hover after a short delay, on focus, and on click.
- A click opens a closed menu. The next click closes it. A click that follows a hover-open keeps it open.
- No disabled, loading, error or empty state. An empty `items` list renders an empty bar.

## Accessibility

- Root is a `nav` named "Main navigation" (localized). Pass `aria-label` to override when a page has more than one nav.
- A leaf item is a plain link.
- A trigger is a button with `aria-haspopup="menu"` and `aria-expanded`. Its panel has `role="menu"` and each link is a `menuitem`.
- Keyboard: Enter or Space toggles; Tab onto a trigger also opens it; ArrowDown opens the menu onto its first item; ArrowDown and ArrowUp move and wrap; Home and End jump; Escape closes and returns focus to the trigger.
- Panels shift to stay inside the viewport.
- Reduced motion: the chevron and panel animation are instant.
- Announcements: none beyond `aria-expanded`.

## Consistency

- Use it for links only. Actions, such as Delete or Export, go in a [DropdownMenu](DropdownMenu.md).
- Do not hide a page that matters behind a trigger: give the primary pages leaf links.
- Do not put a link and children on one item; the link is ignored.
- Render one per page. Do not combine it with a Navbar or GlobalNav for the same links.
- On narrow screens it has a narrow layout (`NavigationMenu.narrow.test.ts`); keep the top level to a handful of items so it fits.

## Do and don't

| Do                                | Don't                                     |
| --------------------------------- | ----------------------------------------- |
| Give each item a unique label     | Repeat a top-level label                  |
| Keep the top level to a handful   | Hang a dozen items off the bar            |
| Use leaf links for the main pages | Hide the main pages inside a dropdown     |
| Use DropdownMenu for actions      | Put Delete or Export in a navigation menu |

## Gaps

- Hover-open can surprise touch and pointer users; the delay is fixed at 200 ms open and 150 ms close.
- A trigger has no link of its own, so a group page cannot also be a destination.
- Only one level of nesting is supported.

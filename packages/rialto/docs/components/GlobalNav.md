# GlobalNav

The cross-app bar for mattbutlerengineering.com: brand, app links, an optional dropdown, a theme toggle and a mobile menu.

## When to use

The top of every page on the site, so a visitor can move between the marketing, hospitality, design system and gen apps. Navigation inside one app: [Sidebar](Sidebar.md) or [Navbar](Navbar.md). A site menu with nested links and no app switching: [NavigationMenu](NavigationMenu.md). A bare brand and actions bar: [AppBar](AppBar.md). Use one per page. See the [decision tree](../decision-tree/index.md).

## Content

The four app links are built in: Home, Hospitality, Design System and Gen Playground. Pass `labels` to localize them; omitted apps keep the English defaults. Link text is a noun, one or two words ([component text](../content/component-text.md)). The brand text "MBE" is the product name and is not translated. The optional `menu` takes a `label` and `items`; the label names the group, such as "Engineering".

## States

- Current app: `currentApp` sets the active link and `aria-current="page"`. With `currentApp="marketing"`, Home is current unless `currentPath` is set to something other than `/`.
- Menu items: mark `current` on the item for the page the visitor is on. The dropdown trigger shows as current when any item is.
- Mobile menu: closed by default. Open and close it with the hamburger.
- No disabled, loading, error or empty state.

## Accessibility

- Root is a `nav` named "Global navigation" (localized). Pass `aria-label` to override.
- Links are real `<a href>`, so moving between apps is a full page load.
- The hamburger is a button with `aria-expanded`, `aria-controls` and a name that flips between open and close menu.
- The dropdown trigger is a button with `aria-expanded` and `aria-controls`. It is not a `menu` role: the panel is a list of links.
- Keyboard: Enter or Space opens a dropdown or the mobile menu; ArrowDown and ArrowUp move through dropdown links and wrap; Escape closes the menu and returns focus to its button.
- Tabbing out of an open mobile menu closes it so focus does not land under the sticky bar. Pointer taps do not.
- Controlled `mobileMenuOpen` lets a page close the menu when another overlay opens.
- The menu also closes on `pagehide` and on a restored page, so Back never shows it open.
- Links meet the target-size check in `GlobalNav.target-size.test.ts`.
- The dropdown trigger sets `aria-current="true"` when any item is current. The dropdown closes on an outside click or when focus leaves it.
- Reduced motion: the hamburger bar transition is turned off. Announcements: none beyond the state attributes.

## Consistency

- Render it once, from the app shell, not per page.
- Always pass `currentApp`; pass `currentPath` from the marketing app so Home is not current on other pages.
- Pass `theme` and `onThemeToggle` together or neither; the toggle only shows when both are set.
- Add a `menu` only for a same-site group of pages. Do not use it to add app links.
- Keep dropdown item labels short and unique: the `href` is the key.

## Do and don't

| Do                                    | Don't                                         |
| ------------------------------------- | --------------------------------------------- |
| Set `currentApp` on every page        | Leave the active link unmarked                |
| Pass `labels` when the page is French | Hard-code English link text in a translation  |
| Mark the current dropdown item        | Highlight the trigger by hand                 |
| Use full links between apps           | Use a router link that expects a client route |

## Gaps

- The four app links are fixed in the component; a new app needs a code change.
- The dropdown trigger has no `aria-haspopup`, so a screen reader does not announce a popup.
- The mobile menu has no focus trap and does not close on an outside click.

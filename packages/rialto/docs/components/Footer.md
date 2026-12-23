# Footer

The page footer: a utility row, or a logo with link columns and a copyright line.

## When to use

The bottom of a public or marketing page, or a thin utility bar with legal links or key hints. Page-level messages: [Banner](Banner.md). Primary navigation: [Navbar](Navbar.md) or [Sidebar](Sidebar.md). Use one footer per page. See the [decision tree](../decision-tree/index.md).

## Content

`minimal` (default) takes any `children`, usually a copyright line and a few links. `rich` takes `logo`, `columns` and `copyright` (text or inline elements such as legal links). Column `title` is one or two words; link `label` names the destination ([component text](../content/component-text.md)). With no `logo` the rich variant shows the "Rialto" wordmark: pass your own for a venue.

## States

Default, hover and focus on links. No disabled, loading, error or empty state. A rich footer with no `columns` renders only the logo and copyright.

## Accessibility

- Root is a `footer`, which is the `contentinfo` landmark when it is a page-level footer.
- In the rich variant the columns sit in a `nav` named "Footer links" (localized) with each column as a list of links. Pass `linksLabel` when several footers share a page so the names stay unique.
- Column titles render as headings (`h2` by default; pass `columnHeadingLevel` to fit the page outline) so screen reader users can jump between link groups.
- Keyboard: Tab moves through links; Enter follows one.
- Links meet the target-size check in `Footer.target-size.test.ts`.
- Reduced motion, announcements: none.

## Consistency

- Pick the variant by page type, not per screen: `rich` for public pages, `minimal` inside the app.
- In the rich variant, `columns` titles must be unique: they are used as keys.
- Do not repeat primary navigation in the footer.
- The minimal variant is a flex row; keep its children short so it wraps cleanly.

## Do and don't

| Do                                       | Don't                              |
| ---------------------------------------- | ---------------------------------- |
| Pass your own `logo` in the rich variant | Ship the default "Rialto" wordmark |
| Set `linksLabel` for a second footer     | Give two footers the same nav name |
| Keep link labels to a few words          | Write full sentences as links      |
| Use minimal for in-app utility bars      | Use rich inside the app shell      |

## Gaps

None found.

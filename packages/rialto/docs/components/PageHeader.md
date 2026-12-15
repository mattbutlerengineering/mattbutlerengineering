# PageHeader

The dark band at the top of a page with breadcrumbs, the page title, badges and actions.

## When to use

The top of a page that has its own title and primary actions, such as a guest or a service. A section heading inside a page: [Heading](Heading.md). A page title with only a path: [Breadcrumb](Breadcrumb.md) alone. Use one per page. See the [decision tree](../decision-tree/index.md).

## Content

`title` is the page name, as short as the nav label that opened it ([component text](../content/component-text.md)). `breadcrumbs` follow the [Breadcrumb](Breadcrumb.md) rules: last item has no `href`. `meta` takes a [Badge](Badge.md) or [Avatar](Avatar.md) beside the title. `actions` take one primary [Button](Button.md) and at most one or two secondary. `children` sit below the title row, for a short summary or tabs.

## States

Default only. Child controls keep their own states. There is no loading, error or empty state: show the title as soon as it is known and use [Skeleton](Skeleton.md) in `children` if needed.

## Accessibility

- Root is a `header` element. Inside a page-level context it is the `banner` landmark; inside `main` or `article` it is not.
- The title is a level-1 [Heading](Heading.md). Do not add another `h1` on the page.
- Breadcrumbs are a `nav` named "Breadcrumb" (localized); set `breadcrumbLabel` when more than one header renders so names stay unique.
- The atmosphere and grain layers are decorative empty elements.
- The band sets the dark surface token so child Badge and Button adapt; check contrast for custom children.
- Keyboard: Tab goes through breadcrumb links, then actions, in DOM order.
- Reduced motion, announcements: none.

## Consistency

- `actions` are hidden on narrow screens. Never put the only way to do something there.
- Use the type size and tokens the component sets; do not restyle the band per page.
- Use `meta` for status, not for actions.
- Title and breadcrumb leaf should say the same thing.

## Do and don't

| Do                                        | Don't                              |
| ----------------------------------------- | ---------------------------------- |
| One `PageHeader` per page                 | Add a second `h1` in the page body |
| Make the last breadcrumb the current page | Link the last breadcrumb to itself |
| Put one primary action in `actions`       | Fill `actions` with five buttons   |
| Offer small-screen access to key actions  | Rely on `actions` on a phone       |
| Put status in `meta`                      | Put a status in the title text     |

## Gaps

- `actions` are hidden on narrow screens with no replacement, so those actions are unreachable on a phone.
- The title is always an `h1`; there is no prop for a different level.

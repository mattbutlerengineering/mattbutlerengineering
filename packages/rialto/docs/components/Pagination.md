# Pagination

Previous and next arrows with numbered page buttons for a list split into pages.

## When to use

A long list or table that the guest or staff member pages through, such as past reservations. Loading more in place: a "Load more" [Button](Button.md). A short list: show it all. Steps in a flow: [Steps](Steps.md). See the [decision tree](../decision-tree/index.md).

## Content

There is no visible text beyond numbers. `ariaLabel` names the control when a page has more than one list; it defaults to "Pagination" (localized). `siblingCount` (default 1) sets how many pages show each side of the current one; first and last always show.

## States

Default, hover, focus, current page and disabled. Previous is disabled on page 1 and next on the last page. An out-of-range `page` is shown as the nearest page in `1..totalPages`, so the status never reads past the total. The caller owns loading and empty states; hide Pagination when `totalPages` is 1.

## Accessibility

- A `nav` with a list of buttons. The current page has `aria-current="page"`; each button is named "Page N" (localized).
- Previous and next have their own accessible names and use `disabled` at the ends.
- Keyboard: Enter or Space goes to the focused page, or to the previous or next one. When previous or next reaches the end and disables itself, focus moves to the current page so it is not lost.
- A visually hidden `role="status"` region (polite) announces the page and total after each change.
- Ellipses are `aria-hidden`.
- Focus ring from `--rialto-shadow-focus`. Reduced motion: no springs.
- Touch target: page and arrow buttons are 32 px on desktop and expand to a 44 px minimum (`@media (pointer: coarse)`) on touch devices (ADR-054).

## Consistency

- Place it below the list it controls, aligned to the list edge.
- Use the default `siblingCount` unless the width is tight; an overflowing row scrolls.
- Keep `page` one-based and pass it from state; the component does not hold it.

## Do and don't

| Do                                                 | Don't                                     |
| -------------------------------------------------- | ----------------------------------------- |
| Set `ariaLabel="Reservations pages"` for two lists | Two unnamed Paginations on one screen     |
| Reset `page` to 1 when a filter changes            | Keep page 7 of a filtered list of 2 pages |
| Hide it when there is one page                     | Show a lone "1"                           |

## Gaps

- No page-size selector or jump-to-page field.

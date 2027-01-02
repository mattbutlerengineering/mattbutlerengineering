# EmptyState

Centred placeholder for a list, table or area with nothing to show.

## When to use

A list has no items or a search found nothing. Content still loading: [Skeleton](Skeleton.md). A failure with content still on the page: [Alert](Alert.md). See [feedback](../patterns/feedback.md). Decision: [ADR-109](../../../../docs/adr/ADR-109-empty-states-share-one-anatomy-and-a-unique-illustration.md).

## Content

`heading` names the state (`No reservations yet`), `description` says why or what to do, `action` is one Button that fixes it (`Add reservation`, `Clear filters`) ([content guide](../content/index.md)). Distinguish "nothing yet" from "no results for your filters". Optional `secondaryAction` is a help link whose text names the destination.

## States

`kind`: `first-use`, `no-results`, `cleared`, `error`, `no-permission`. Surface `flat` (default) and `elevated`; sizes `sm` and `md`. `illustration` picks the page's drawing from the registered set. This component is itself the empty state.

## Accessibility

- The `heading` renders through Heading; set `headingLevel` (default 2) so it fits the page outline.
- The illustration is `aria-hidden`. Silent by default: it appears with the page and should not announce itself. Set `announce` where it replaces results after a user action (a filter that empties a list); that adds a polite live region.
- Keyboard and focus: the `action` Button and optional secondary link.
- Motion uses duration tokens, so reduced motion stops the bob and sway.

## Consistency

Use inside the container that would hold the items (table body, list area). Pass a unique `illustration` for the page or feature. Do not hand-roll "No data" text. Compact option lists (Autocomplete, Combobox) keep their own empty row.

## Do and don't

| Do                                                                                                  | Don't                     |
| --------------------------------------------------------------------------------------------------- | ------------------------- |
| `<EmptyState illustration="search" heading="No results" action={<Button>Clear filters</Button>} />` | "No data" in a bare `<p>` |

## Gaps

None found.

Decision: [ADR-057](../../../../docs/adr/ADR-057-loading-success-and-failure-have-one-pattern-each.md) sets how loading, success and failure show. [ADR-109](../../../../docs/adr/ADR-109-empty-states-share-one-anatomy-and-a-unique-illustration.md) sets empty-state anatomy.

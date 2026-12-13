# EmptyState

Centred placeholder for a list, table or area with nothing to show.

## When to use

A list has no items or a search found nothing. Content still loading: [Skeleton](Skeleton.md). A failure: [Alert](Alert.md). See [feedback](../patterns/feedback.md).

## Content

`heading` names the state (`No reservations yet`), `description` says why or what to do, `action` is one Button that fixes it (`Add reservation`, `Clear filters`) ([content guide](../content/index.md)). Distinguish "nothing yet" from "no results for your filters".

## States

Variants `flat` (default) and `elevated`; sizes `sm` and `md`. Default open-box icon unless `icon` is given. This component is itself the empty state.

## Accessibility

- The `heading` renders through Heading; set `headingLevel` (default 2) so it fits the page outline.
- The default illustration is `aria-hidden`. No live region: it appears with the page or after a filter change, and does not announce itself.
- Keyboard and focus: the `action` Button only.

## Consistency

Use inside the container that would hold the items (table body, list area). Hospitality has 25 files using it. Do not hand-roll "No data" text.

## Do and don't

| Do                                                                            | Don't                     |
| ----------------------------------------------------------------------------- | ------------------------- |
| `<EmptyState heading="No results" action={<Button>Clear filters</Button>} />` | "No data" in a bare `<p>` |

## Gaps

- It does not announce when a filter change empties a list; a polite live region around the results is the caller's job and is not documented elsewhere.

Decision: [ADR-057](../../../../docs/adr/ADR-057-loading-success-and-failure-have-one-pattern-each.md) sets how loading, success and failure show.

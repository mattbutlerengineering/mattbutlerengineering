---
id: ADR-086
title: Dashboard Pages Share One Rhythm and Three Widths
status: active
date: 2026-12-30
---

# ADR-086: Dashboard Pages Share One Rhythm and Three Widths

The Owner asked on 2026-12-30 for a consistency audit of `apps/hospitality`, including a decision on why some pages cap their content width and others do not. Extends [ADR-049](ADR-049-hospitality-pages-share-one-body-state-and-overlay-pattern.md).

## Context

ADR-049 rule 3 wraps each page body in `PageBody`, but no test checked it and one of 32 dashboard files does. So each page sets its own section gap, or none: on Guests the "Recovery Desk" heading touched the card above it, until #15378 gave it its own tab. `PageHeader`'s `aside` set no gap, so two header buttons touched until #15412. Page CSS caps widths at 40rem, 48rem, 56rem, 64rem, 72rem and 800px, some centred and some not, and the header starts in a different place as a result.

## Decision

1. Every dashboard page is `PageHeader` plus `PageBody`.
2. A page has one of three widths, chosen by its content:

   | `width`          | Cap   | Used for                                                 |
   | ---------------- | ----- | -------------------------------------------------------- |
   | `full` (default) | none  | tables, timelines, boards, floor plans, card grids, chat |
   | `reading`        | 48rem | prose: Terminology, the availability guide               |
   | `form`           | 40rem | single-column forms: booking rules                       |

3. A page declares its width once, and the header and body share it, so header actions line up with the content's right edge.
4. Dashboard pages are aligned to the start, never centred, and page CSS sets no `max-width` or auto margin on its root.
5. `PageHeader`'s `aside` owns the gap between actions. Two controls or cards never sit under 4px apart, except joined controls ([ADR-073](ADR-073-joined-controls-share-a-surface-contract.md)), navigation lists and tables.
6. A figure in a tile uses `KpiStat`, and a tile is never wrapped in a `Card`.
7. Guest pages stay centred and use the same 40rem and 48rem caps. The two-column public booking page is the one exception.

`src/pages/page-anatomy.test.ts` checks rules 1 (`missing-page-body`) and 4 (`custom-page-width`). The responsive audit's `touching` count checks rule 5.

## Consequences

- Today's offenders are listed in `design-consistency-allowlist.json`, and touching pairs are counted in `responsive-budget.json`. Both only shrink.
- The allowlist is per file, so a second violation in a listed file passes. Review catches it until the file leaves the list.
- `PageHeader` needs a way to take the page's width (rule 3). That lands with the first page fix.
- Rules 2, 6 and 7 rely on review. The width check reads root selectors only, so a cap on an inner wrapper also relies on review.
- The `touching` count runs locally, not in CI ([ADR-055](ADR-055-ui-polish-is-measured-at-four-widths-and-ratcheted.md)).

## Alternatives Considered

- **One cap for every page.** It wastes a wide screen on the timeline and floor plan.
- **No caps.** Prose and single-column forms become hard to read at 1440px.
- **Cap the body only.** Header actions drift far to the right of a narrow form.
- **Centre capped pages.** The title then moves between pages.

---
id: ADR-046
title: Every Page Has One Primary Button as Its Main Action, in the Page Header
status: active
date: 2026-11-30
---

# ADR-046: Every Page Has One Primary Button as Its Main Action, in the Page Header

The Owner asked for this in session on 2026-11-30 (issue #10780, implementation #10781). The number 046 is provisional: it was the next free number against `origin/main` at writing, and the final number is taken at merge per the ADR protocol.

## Context

The availability pages (`/hospitality/availability/*`) fill the `aside` slot of `apps/hospitality/src/components/PageHeader.tsx` with underlined text links. The seasonal hours page shows "Back to Availability" and "Add seasonal hours" as two identical-looking links, so the main action has no more weight than the way out. No availability page header has a primary Button. The special dates "Add" Button sits in a toolbar inside the body (`SpecialDatesTab.tsx`), and the booking rules page has no header action at all.

Each page also styles its own `.link` class, so the links drift apart.

## Decision

1. Every page that has a main action shows exactly one `variant="primary"` Button for it, in the right side of the page header (Add seasonal hours, Add special dates, Close or pause).
2. Other header actions are secondary or ghost Buttons. A bare underlined text link is not a header action.
3. A header does not carry a "Back to ..." link. The breadcrumb is the way back (ADR-048).
4. When a page's main action is submitting a form (the hours editors), the primary Button lives in the form actions (ADR-047), and the header shows none. A page never shows two primaries.
5. A page that lists records shows them as a list of rialto `Card`s. Per-record actions (Edit, Duplicate, Delete) sit on the card and are Buttons, with Delete as a ghost Button.
6. A page with no main action (a read-only view) shows no primary Button.

## Consequences

- Header actions are rendered through one shared pattern, so the per-page `.link` classes go away as pages are touched.
- Availability pages that break the rule are fixed under #10781. Pages elsewhere in the app are fixed as they are touched, not in one sweep.
- Managers-only actions are hidden for other roles, so a header can legitimately have no primary for them.
- Visual baselines for the changed pages are regenerated.

## Alternatives Considered

- **Keep text links in the header.** It is the current state, and it gives the main action no emphasis.
- **Put the primary Button in the page body.** It scrolls away on long pages and sits in a different place on each page.
- **Allow two primaries when both are important.** It removes the point of a primary. A second action is secondary.

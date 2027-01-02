---
id: ADR-089
title: Each Figure and Action Has One Home
status: active
date: 2026-12-30
---

# ADR-089: Each Figure and Action Has One Home

> **Amended by [ADR-109](ADR-109-empty-states-share-one-anatomy-and-a-unique-illustration.md)** for an empty list body only: the empty state may repeat the header create action, because that body is what the operator reads. When a create form is already visible in the body, rule 4 still holds.

## Context

Dashboard, Timeline, Reservations and Tonight's Service each count the day's bookings. Dashboard and Timeline disagreed (3 and 4, one counting a cancelled booking) until #15338 gave them one rule. History and Activity both list changes. Until #15394, Profile showed "Member since" twice, and the Menus empty state repeated a button that was already visible. The Waitlist empty state did too.

## Decision

1. Each figure and each action has one owning page, listed in the [page standard](../design/hospitality-page-standard.md). Another page links to it, or shows the same value from the same code.
2. "Reservations" and "covers" exclude cancelled and no-show bookings. A figure that includes them says so in its label.
3. A page states a fact once.
4. An empty state offers an action only when the same action is not already visible.
5. A new page names, in its pull request, the job no existing page does.

## Consequences

- No test can judge duplicate purpose, so review holds these rules.
- Existing duplicates are filed as issues. Merging or removing a page is the Owner's decision.

## Alternatives Considered

- **Merge the duplicates now.** It removes pages people may rely on, which is the Owner's call.
- **Leave it to each feature.** That produced four counts of one day.

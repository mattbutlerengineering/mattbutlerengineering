---
id: ADR-088
title: A Destination Has One Name
status: active
date: 2026-12-30
---

# ADR-088: A Destination Has One Name

Extends [ADR-048](ADR-048-breadcrumb-labels-match-sidebar-and-page-titles.md), whose test covers only the Availability children.

## Context

Admin is "Users" in the sidebar, "Admin" in its title and "Admin > Admin" in the breadcrumb. Group is "All venues" in the crumb and "Group Command Center" in the title. Event and menu records read "Details" and a floor plan record reads "Floor Plan", because no page calls `useRecordCrumb`. The es-MX Timeline title and nav label use different words.

## Decision

1. The sidebar or rail item, the breadcrumb and the page title read the same in every locale. The document title follows the breadcrumb. The one exception is the Dashboard's crumb, the root "Home" of every trail (ADR-048 rule 1).
2. A record route's title and crumb name the record.
3. Sentence case in every label, heading and button.
4. One term per concept. The dashboard's words are the ones Terminology defines, and en-US is spelled in American English.
5. A new URL segment is the slug of its label.
6. Renaming an existing URL or label needs the Owner's approval, and an old URL keeps redirecting.

`src/pages/page-names.test.ts` checks rules 1 and 2, with today's mismatches listed in it.

## Consequences

- A new dashboard route fails the test until it has its names listed.
- Rules 3 to 5 rely on review.
- Existing URLs such as `/night` and `/briefing` stay until the Owner decides.

## Alternatives Considered

- **Derive crumbs and titles from one route table.** The better end state, and a larger change than the mismatches need.
- **Allow a longer page title than the nav label.** A reader cannot tell whether they arrived where they clicked.

---
id: ADR-048
title: Breadcrumb Labels Match the Sidebar and the Page Title
status: active
date: 2026-11-30
---

# ADR-048: Breadcrumb Labels Match the Sidebar and the Page Title

The Owner asked for this in session on 2026-11-30 (issue #10780, implementation #10781). The number 048 is provisional: it was the next free number against `origin/main` at writing, and the final number is taken at merge per the ADR protocol.

## Context

Breadcrumbs are built in one place: `ROUTE_LABEL_KEYS` and `routeLabel()` in `apps/hospitality/src/components/DashboardLayout.tsx`, from the path segments. The labels disagree with the sidebar and page titles:

- Overview: the crumb says "Availability", the sidebar says "Overview".
- Closures: the crumb says "Closures", the page title and sidebar say "Closures and pauses".
- `availability/seasonal/:id`: the crumb is the generic "Edit seasonal hours", the page title is "Edit {name}".
- `availability/floor-plans/:id`: no key exists, so the crumb falls back to "Details".
- `availability/special-dates/new` has a key, but no such route exists.
- Regular hours: the `hours` key is top-level, not under `availability/`.
- `availability/seasonal/compare`: the crumb is "One service across all hours", the link to it says "Edit one service across all hours".

## Decision

1. The trail is Home, then the section, then the page, with one crumb per route level.
2. A crumb uses the same catalog key as the sidebar item for that route.
3. A detail route (`seasonal/:id`, `floor-plans/:id`) uses the record's name, matching the page title.
4. Every routed path has a label entry. The "Details" fallback is only for paths no route declares.
5. A label entry exists only for a route that exists.
6. A test walks the routes declared in `apps/hospitality/src/main.tsx` and fails when a route has no label or a label has no route.

## Consequences

- The seven mismatches above are fixed under #10781, with the route-coverage test added in the same change.
- Adding a route without a label fails the test instead of showing "Details" in production.
- Renaming a sidebar item renames the crumb, because both read one key.

## Alternatives Considered

- **Derive crumbs from the routes themselves.** It would remove the table, but it is a larger change than the mismatches need. The table stays, with a test.
- **Leave crumbs generic.** It is the current state, and it contradicts the page the user is on.

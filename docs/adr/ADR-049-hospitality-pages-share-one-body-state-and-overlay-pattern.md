---
id: ADR-049
title: Hospitality Pages Share One Body, State and Overlay Pattern
status: active
date: 2026-12-01
---

# ADR-049: Hospitality Pages Share One Body, State and Overlay Pattern

The Owner asked on 2026-12-01 for a design-consistency audit of `apps/hospitality` and one pattern to follow. The audit covered 41 routes. [ADR-046](ADR-046-every-page-has-one-primary-button-in-its-header.md), [ADR-047](ADR-047-form-actions-sit-at-the-bottom-right-primary-last.md) and [ADR-048](ADR-048-breadcrumb-labels-match-sidebar-and-page-titles.md) already settle header actions, form actions and breadcrumbs. This ADR covers what they leave open.

## Context

Every page already uses the app's `PageHeader`, and `src/pages/page-header-usage.test.ts` blocks a hand-built `h1`. Below the header the pages differ:

- **Container:** `DashboardLayout`'s `<main>` already applies page padding, yet three pages add their own `padding: lg` on top. Max widths are 48rem, 56rem centered, 800px left-aligned, or none. Three pages have an empty `.container {}` rule.
- **Header actions:** three pages wrap `PageHeader` and a sibling button in their own `.header` div instead of using `aside`, which ADR-046 puts the actions in.
- **Loading:** one page shows a custom CSS spinner where the rest show a `Skeleton`.
- **Failure and empty states:** one page shows a load failure as an empty state, one builds its own empty div, and "no venue chosen" is handled five ways.
- **Overlays:** seven hand-built `role="dialog"` modals, at z-index 50, 100 and 10000, with two backdrop opacities.

## Decision

A dashboard page is `PageHeader` plus a body, inside `DashboardLayout`'s `<main>`.

1. **Padding.** `<main>` owns page padding. A page's root adds none.
2. **Header.** Use the app's `components/PageHeader.tsx`. Rialto's `PageHeader` stays unused here because the app's version carries the resource chip and the focus target `useFocusAfter` relies on. Actions go in its `aside` (ADR-046), with no wrapper `.header` div.
3. **Body.** Wrap the body in `PageBody`. `width` is `full` (default), `reading` (48rem) or `form` (40rem). `layout="fill"` is for full-height editors and chat. `PageBody` also sets the gap between sections.
4. **States, in this order.**
   - Loading: rialto `Skeleton` under the real `PageHeader`. No spinners.
   - Load failure: `ErrorRetryBanner`, beside any content already loaded. The one exception is the Timeline, which has nothing to draw when its first load fails and shows a headed `EmptyState` with Retry (ux.md, pinned by its tests).
   - Action or save failure: a dismissible rialto `Alert variant="error"`.
   - Empty: rialto `EmptyState`.
   - No venue chosen: `NoVenueState`, given the page's own translated sentence.
5. **Overlays.** Rialto `Dialog`, `ConfirmDialog` or `Drawer` only. No hand-built `role="dialog"`.

`src/pages/page-anatomy.test.ts` enforces rules 1, 2 (no wrapper), 4 (no spinner) and 5. `design-consistency-allowlist.json` lists the files that still break a rule; entries only shrink.

## Consequences

- A new page copies one shape, and `CONVENTIONS.md` §1, §7, §9 describe it.
- Removing doubled padding and wrapper headers shifts layout on about ten pages, so visual baselines are regenerated after merge.
- Replacing the seven modals changes focus, scroll-lock and backdrop behavior to rialto's. E2E selectors keep working only if accessible names and test ids are preserved.
- Rules the tests cannot see (the width choice, the order of states) rely on review.

## Alternatives Considered

- **Adopt rialto's `PageHeader`.** It lacks the resource chip and focus target, and moving them into rialto serves one app.
- **Leave patterns per feature area.** The Availability pages already agree with each other, but a manager moving between Guests, Menus and Availability meets three layouts.
- **Allow wrapper headers when a page has many actions.** `aside` wraps beneath the title below 768px, so it already handles many actions.

## See Also

- [ADR-001](ADR-001-rialto-over-tailwind.md), [ADR-044](ADR-044-every-user-facing-refusal-offers-a-path-to-fix-it.md), [ADR-050](ADR-050-hospitality-styles-use-tokens-for-every-scale.md)

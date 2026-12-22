---
id: ADR-075
title: Use Progressive View Transitions API for Guest, Marketing, and Showcase Route Continuity
status: active
date: 2026-12-22
---

# ADR-075: Use Progressive View Transitions API for Guest, Marketing, and Showcase Route Continuity

Builds on [ADR-025](ADR-025-motion-presets-through-context.md), [ADR-033](ADR-033-expressive-motion-and-atmosphere-repo-wide.md), and [ADR-074](ADR-074-css-starting-style-and-asymmetric-transition-primitives.md). Evidence: [`docs/features/motion-transitions/audit.md`](../features/motion-transitions/audit.md).

## Context

`transitions.dev` models page changes with a synthetic side-by-side slide + blur (`#10 P8`). That adds wrapper complexity, fails our zero-blur constraint, and risks layout bugs on back/forward navigation. Modern browsers provide the native **View Transitions API** (`document.startViewTransition`), and React Router already supports progressive `viewTransition` on `<Link>`.

## Decision

1. **Adopt progressive View Transitions API** via:
   - `packages/rialto/src/tokens/transitions.css` (imported by `tokens/index.css`): styles `::view-transition-old(root)` and `::view-transition-new(root)` with `var(--rialto-duration-standard)` and `var(--rialto-ease-precision)` under `@media (prefers-reduced-motion: no-preference)`, and zeroes animation duration under `@media (prefers-reduced-motion: reduce)`.
   - `packages/rialto/src/hooks/useViewTransition.ts`: a provider-free, no-throw hook wrapping `document.startViewTransition` that calls `update()` directly when `useMotionPreset().reduced` is `true` or the API is unavailable.
2. **Scoped surfaces:**
   - **Allowed:** Guest-facing public routes (`apps/hospitality` public booking/menu links), `apps/marketing` top-level/story navigation, and `apps/rialto-web` navigation.
   - **Prohibited:** 100+/day staff tab switches, filters, command palette opens, or dense table sorting (`motion.md §2`).
3. **Zero blur, zero extra dependencies:** Root cross-fade uses opacity only and ships 0 KB of third-party runtime JS.

## Consequences

- Supported browsers get a calm, token-timed cross-fade between public/showcase pages with no React wrapper clutter.
- Unsupported browsers and reduced-motion users get instant navigation with zero errors or layout shifts.
- Playwright visual regression and axe checks remain unaffected because transitions are instant under `prefers-reduced-motion: reduce` and complete within 150ms otherwise.

## Alternatives Considered

- **Framer Motion `AnimatePresence` around React Router `<Outlet>`:** Rejected — complicates route state, focus restoration, and scroll restoration across all SPAs.
- **Side-by-side directional slide with blur (`transitions.dev` `#10 P8`):** Rejected — violates zero-blur limit and risks visual clutter on wide desktop viewports.

## See Also

- [ADR-025](ADR-025-motion-presets-through-context.md), [ADR-033](ADR-033-expressive-motion-and-atmosphere-repo-wide.md), [ADR-074](ADR-074-css-starting-style-and-asymmetric-transition-primitives.md).

---
id: ADR-074
title: Allow CSS @starting-style Reveals, Add Asymmetric Exit Preset, and Enforce Zero-Blur Compositor Motion
status: active
date: 2026-12-22
---

# ADR-074: Allow CSS @starting-style Reveals, Add Asymmetric Exit Preset, and Enforce Zero-Blur Compositor Motion

Amends the motion channel rule in `packages/rialto/CLAUDE.md`. Builds on [ADR-025](ADR-025-motion-presets-through-context.md), [ADR-033](ADR-033-expressive-motion-and-atmosphere-repo-wide.md), [ADR-050](ADR-050-hospitality-styles-use-tokens-for-every-scale.md), and [ADR-057](ADR-057-loading-success-and-failure-have-one-pattern-each.md). Evidence: [`docs/features/motion-transitions/audit.md`](../features/motion-transitions/audit.md).

## Context

Our audit of all 66 transitions in `transitions.dev/library.html` exposed two structural tensions in the existing Rialto motion rules:

1. `packages/rialto/CLAUDE.md` stated _"Framer Motion for all animations (not CSS transitions for interactive elements); CSS transitions are acceptable for simple hover color changes."_ That forbids zero-JS CSS `@starting-style` entry fades, compositor `scaleX` connector fills, and token-timed SVG/label choreography that cost no JS runtime and automatically zero out under `reduced-motion.ts`.
2. `packages/rialto/docs/motion.md §4` already specifies asymmetric exits (_"50 to 100ms shorter than the matching entrance"_), yet `useMotionPreset()` only exposed `precision` (`0.15s`), `spring`, and `springGentle`. Overlays (`Dialog`, `Drawer`, `Popover`, `DropdownMenu`) reused the full entrance preset for exits.

Meanwhile, many external UI transition libraries rely on `filter: blur(...)`, SVG gooey filters, `scale < 0.9`, or pointer-hover lift/scale — all of which hurt tablet UX, mobile GPU performance, or existing tripwire tests.

## Decision

1. **Formalize the two-channel split (amending `packages/rialto/CLAUDE.md`):**
   - **CSS channel** (`CSS Modules` + `@starting-style` + `--rialto-duration-*` / `--rialto-ease-*`) is allowed for non-spring entry reveals, hover color transitions, calm status/running shimmers, compositor `scaleX` progress fills, and label fade choreography. Every duration and easing MUST come from Rialto tokens so `reduced-motion.ts` and `vibes.ts` control them.
   - **Framer Motion channel** (`useMotionPreset()`) remains required for spring physics, coordinated mount/unmount exits (`AnimatePresence`), gesture/tap feedback, SVG `pathLength` stroke draws, and `layout` animations.
2. **Add `precisionExit` to `tokens/motion.ts` and `useMotionPreset()`:**
   - Default vibe: `{ duration: 0.1, ease: [0.25, 0.1, 0.25, 1] }` (50ms shorter than `precision`'s `0.15s`).
   - `game` vibe: `{ duration: 0.06, ease: [0.25, 0.1, 0.25, 1] }` (matches `game`'s `--rialto-duration-fast`).
   - Reduced motion: `{ duration: 0 }`.
   - Preserves the provider-free no-throw contract (`ADR-025`).
3. **Adopt clean-room primitives:** `ContentReveal` (`@starting-style` opacity reveal), `AnimatedNumber` (per-digit `tabular-nums` subtle cross-fade on changed digits only), and `IconSwap` (blur-free `scale: 0.92 -> 1` + `opacity` icon swap).
4. **Keep non-relaxed limits STRICT:**
   - Compositor-only (`transform`, `opacity`, SVG `pathLength`/`stroke-dashoffset`, or Framer `layout`).
   - **No `filter: blur()` animations and no SVG gooey filters.**
   - Scale floor `>= 0.9`; no hover scale or hover translate on productive controls.
   - Gate pointer-hover transitions behind `@media (hover: hover) and (pointer: fine)` where applicable (FOH tablets and guest phones).
   - CSS logical properties and `[dir="rtl"]` overrides for directional `translateX` / `transform-origin`.
   - WCAG 2.2.2 (pause >5s / offscreen), 2.3.1 (≤3 flashes/s), 2.3.3 (reduced motion preserves information), zero axe violations.

## Consequences

- Overlays and menus exit snappier (100ms vs 150ms+, or 60ms in `game` vibe) without inventing ad-hoc per-component fallbacks.
- Post-skeleton content reveals use zero JS via `@starting-style` and degrade instantly to visible content in browsers without `@starting-style` or under reduced motion.
- Motion stays cohesive, fast on hospitality tablets/phones, and strictly compliant with all `packages/rialto/src/test/motion/*` tripwires.

## Alternatives Considered

- **Allow bounded `filter: blur(<= 4px)` on text/icon swaps:** Rejected — `blur()` forces expensive compositing passes on mobile/tablets and blurs text legibility during state changes; opacity + subtle transform conveys the state cleanly.
- **Keep Framer-only rule for all transitions:** Rejected — forces unnecessary JS animation overhead for simple opacity reveals and connector fills that CSS tokens + `@starting-style` express natively.
- **Adopt `transitions.dev` snippets/skill verbatim:** Rejected — licensing terms forbid repackaging as a competing design system library, and third-party agent skills require the `AGENTS.md` `/evaluate-tool` gate.

## See Also

- [ADR-025](ADR-025-motion-presets-through-context.md), [ADR-033](ADR-033-expressive-motion-and-atmosphere-repo-wide.md), [ADR-057](ADR-057-loading-success-and-failure-have-one-pattern-each.md), [ADR-075](ADR-075-progressive-view-transitions-for-route-continuity.md).
- [`packages/rialto/docs/motion.md`](../../packages/rialto/docs/motion.md), [`docs/features/motion-transitions/audit.md`](../features/motion-transitions/audit.md).

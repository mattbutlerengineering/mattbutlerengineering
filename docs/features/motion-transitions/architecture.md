# Motion Transitions Architecture

## Context

This run evaluates all 66 transitions in `transitions.dev/library.html` (see [`audit.md`](./audit.md)), closes the gaps identified in Phase 2 research, and codifies two architectural decisions:

- **[ADR-074](../../adr/ADR-074-css-starting-style-and-asymmetric-transition-primitives.md)** — Two-channel CSS (`@starting-style` + tokens) vs. Framer Motion seam, `precisionExit`, and strict compositor-only / zero-blur / touch rules.
- **[ADR-075](../../adr/ADR-075-progressive-view-transitions-for-route-continuity.md)** — Progressive View Transitions API for guest, marketing, and showcase route continuity.

## Architecture

### Two-Channel Motion System

1. **CSS Token Channel** (`tokens/shadows.css`, `tokens/transitions.css`, CSS Modules)
   - Used for hover color changes, non-spring `@starting-style` entry reveals (`ContentReveal`), subtle running shimmer loops (`AgentActivity`), compositor `scaleX` connector fills (`Steps`), and root `::view-transition-*` cross-fades.
   - All durations and easings come strictly from `--rialto-duration-*` and `--rialto-ease-*`, so `reduced-motion.ts` and `vibes.ts` (`game`) retime or zero them automatically.
2. **Framer Motion Channel** (`tokens/motion.ts`, `useMotionPreset()`)
   - Used for spring physics, coordinated mount/unmount exits (`AnimatePresence`), gesture/tap feedback, SVG `pathLength` stroke draws, and `layout` animations.
   - Adds `precisionExit` (`0.1s` default, `0.06s` `game`, `0s` `reduced`) so overlays and menus exit faster than they enter (`motion.md §4`).
   - Preserves the provider-free no-throw contract (`ADR-025`).

### New Primitives & Hook

| Unit                | Location                                                      | Purpose                                                                                    | Reduced-Motion Behavior                        |
| ------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| `precisionExit`     | `packages/rialto/src/tokens/motion.ts` + `useMotionPreset.ts` | Faster exit transition (100ms std / 60ms `game` / 0ms reduced)                             | `{ duration: 0 }`                              |
| `transitions.css`   | `packages/rialto/src/tokens/transitions.css`                  | Progressive root `::view-transition-*` cross-fade using tokens                             | `animation-duration: 0s !important`            |
| `useViewTransition` | `packages/rialto/src/hooks/useViewTransition.ts`              | Provider-free safe wrapper around `document.startViewTransition`                           | Calls `update()` synchronously                 |
| `ContentReveal`     | `packages/rialto/src/components/ContentReveal/`               | Zero-JS CSS `@starting-style` opacity fade (optional 4px subtle lift)                      | Instant (tokens zeroed by `reduced-motion.ts`) |
| `AnimatedNumber`    | `packages/rialto/src/components/AnimatedNumber/`              | Per-digit `tabular-nums` subtle cross-fade on changed digits only; single accessible label | Instant single-frame update                    |
| `IconSwap`          | `packages/rialto/src/components/IconSwap/`                    | Blur-free `scale: 0.92 -> 1` + `opacity` swap for copy/status icon transitions             | Instant swap                                   |

### Upgraded Components

- `DropdownMenu`, `Dialog`, `Drawer`, `Popover` → asymmetric `precisionExit` on close.
- `Checkbox` → SVG `pathLength` checkmark draw (scale floor `>= 0.9` preserved).
- `Steps` → completed check `pathLength` draw + RTL-flipped `scaleX` connector fill.
- `AgentActivity` → token-only running-step shimmer (paused under reduced motion) + `done` check `pathLength` draw + `ContentReveal` detail reveal.
- `Calendar` → directional month slide (`±10px`, RTL-flipped, `precision`).
- `Sidebar` → choreographed label opacity fade using `--rialto-duration-fast`.

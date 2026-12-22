# HospitalityScene

Low-fidelity vector vignette showing one of five hospitality actions (holding the door open, pulling out a chair, lighting a table candle, pouring a glass, or lifting a cloche).

## When to use

Use for guest-facing welcomes, confirmation moments, or quiet branded waits where warmth matters more than throughput. Do not place on dense staff screens or beside fields someone is actively filling in. See the [decision tree](../decision-tree/index.md) for status, loading, and decoration alternatives.

## Content

Supply a short, plain `aria-label` describing the moment (for example, `"Welcoming you inside"` or `"Your reservation is ready"`), not the drawing geometry. Follow the [component text limits](../content/component-text.md).

## States

No interactive, hover, focus, active, disabled, error, or empty states apply. Visual modes are controlled by `scene` (`"door"`, `"chair"`, `"candle"`, `"pour"`, `"cloche"`), `size` (`"sm"`, `"md"`, `"lg"`), `loop` (`true` by default, or `false` to play once and hold the final pose), and `paused` (`false` by default). Playback also pauses automatically when scrolled offscreen.

## Accessibility

- Role and ARIA contract: `role="img"` on the root element; inner `<svg>` has `aria-hidden="true"` and `focusable="false"`.
- Keyboard map: none (non-interactive).
- Focus management: none (non-interactive).
- Accessible name: required `aria-label` prop.
- Non-colour cues: meaning is conveyed by silhouette and motion, never by colour alone.
- Touch target: none (non-interactive).
- Reduced motion: reads `useMotionPreset().reduced` and mirrors `@media (prefers-reduced-motion: reduce)` so every scene holds still in its clearest hospitality pose. Pauses offscreen via `IntersectionObserver` and on demand via `paused` (WCAG 2.2.2).
- Announcements: none.

## Consistency

Sizes are `sm` (`3rem`), `md` (`5rem`, default), and `lg` (`7.5rem`). Cycle timing derives from `--rialto-duration-ambient`, easing from `--rialto-ease-smooth` / `--rialto-ease-precision`, and colours strictly from Rialto tokens (`--rialto-text-*`, `--rialto-surface-*`, `--rialto-border*`, `--rialto-accent-muted`, `--rialto-accent-glow`, `--rialto-warning`, `--rialto-plum`). Keyframes animate only `transform` and `opacity`.

## Do and don't

| Do                                                                           | Don't                                                                    |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Pair with concise visible copy for a booking confirmation, welcome, or wait  | Use beside a form input someone is actively filling in                   |
| Wire `paused` or use `loop={false}` when embedding beside persistent text    | Rely on the animation as the only indicator of a booking or error status |
| Describe the guest moment in `aria-label` (e.g. `"Pouring a glass of wine"`) | Leave `aria-label` describing shapes (e.g. `"SVG bottle tilting"`)       |

## Gaps

None found.

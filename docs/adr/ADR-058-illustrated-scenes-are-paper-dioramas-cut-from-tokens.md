---
id: ADR-058
title: Illustrated Scenes Are Paper Dioramas Cut From Tokens
status: active
date: 2026-12-13
---

> **Amended by [ADR-070](ADR-070-the-landing-hero-may-play-its-own-night-with-safeguards.md)** for the signed-out landing hero only: it may run its own clock and captions, use an art palette, and loop with a pause control. Every other diorama follows this ADR as written.

# ADR-058: Illustrated Scenes Are Paper Dioramas Cut From Tokens

## Context

The signed-out hospitality landing tells one night of service, but its hero opened on `SilkFlow`, an abstract flow that shows nothing a venue would recognise. The Owner wanted the hero to show the place the night happens in, in the style of layered paper-cut shadow boxes: flat sheets stacked in depth, each casting a soft shadow on the one behind, with light shining through.

The first version was a standalone HTML prototype: a paper restaurant street that ran its own night from 15:00 to 07:00 on a timer, with captions, rain and walking guests. The Owner approved the look and asked for it on the landing "using my design system theme when possible" (#12003, PR #12004).

Porting the prototype to the landing showed what this kind of scene needs to fit the repo:

- The prototype's colours were hex values. Rialto allows only tokens (ADR-001), so every colour had to be remapped.
- Its timer told its own night. The landing already tells the night through scroll and its clock rail, so a second clock on the page would disagree with the first.
- Placed behind the hero copy, the scene put the subtitle on the velvet shop sign, which failed colour contrast.
- Its ambient loops ran forever. ADR-033 and the motion policy require a loop longer than 5 seconds to have a pause control, and `bounded-loops.test.ts` already holds rialto's decorative loops to 5 seconds in total.

The Owner wants the same kind of scene on other pages. This ADR records how to build one.

## Decision

**An illustration that sets the scene for a page is a paper diorama: stacked SVG layers of flat paper shapes, every colour a Rialto token through a named tone, decorative, under or beside the copy and never behind it, with motion timed from duration tokens that ends by itself within 5 seconds.**

The first diorama is `PaperStreet` in `apps/hospitality/src/components/showcase/` (`paper-street.ts`, `paper-street.module.css`, `PaperStreet.tsx`). Copy its structure.

**Structure rules.**

1. **The scene is a pure model.** A `*.ts` module builds the scene as data: layers of shapes (`rect`, `path`, `circle`, `ellipse`, `line`, `g`), with seeded randomness so every build is identical. A thin component renders the model. Tests read the model without a DOM.
2. **Depth is stacked layers.** Five to eight layers, back to front (sky, far skyline, near skyline, the subject, its foreground, the ground, a foliage frame). Each layer is its own `<svg>` with the same `viewBox`. The stylesheet gives each layer a cut-edge highlight and a drop shadow. The shadow colour comes from a token through `color-mix()`, never a literal.
3. **The view box is wide, the subject is central.** Draw extra scenery to both sides, so the view box is at least twice as wide as it is tall, and render with `preserveAspectRatio="xMidYMax slice"`. Any width then fills edge to edge with no letterbox. The subject must sit inside the crop a 375px screen shows.

**Colour rules.**

4. **Shapes name tones, never colours.** A shape carries a `tone` from the module's `TONES` list. It holds no `fill`, `stroke`, `color` or `style` value other than `none`.
5. **One stylesheet maps every tone to a token.** Each tone class sets `--paper: var(--rialto-*)`, and shapes paint with `var(--paper)`. No hex or colour function appears in the stylesheet. Any custom property the component sets inline (a stagger index, a phase) is also declared with a default in that stylesheet, or `phantom-tokens.test.mjs` fails it as unresolved.
6. **The palette:**

   | Role                              | Token                                                                   |
   | --------------------------------- | ----------------------------------------------------------------------- |
   | Paper, far to near                | `--rialto-surface-recessed`, `-matte`, `-tinted`, `-deep`, `-elevated`  |
   | Ink (posts, outlines, birds)      | `--rialto-text-primary`                                                 |
   | Silhouettes on lit glass          | `--rialto-text-on-accent`, which is dark in both themes                 |
   | Signature fabric (awnings, signs) | `--rialto-surface-velvet`                                               |
   | Neon                              | `--rialto-neon-*`                                                       |
   | Light (windows, lamps, glow)      | `--rialto-accent-glow`, or `color-mix()` of `--rialto-accent` (ADR-033) |

   Gold is light, never a flat fill for paper.

7. **The page's theme paints the scene.** A diorama never sets its own `data-theme`. Light paper by day and charcoal by night come from the theme the page is already in.
8. **Lights follow a prop.** Shapes that are lit carry `motion: "light"`, and the component takes a boolean such as `lit` from the page, the way `DoorsScene` takes `lit`. On the showcase landing `lit` is `sky === "dark"`.

**Placement and content rules.**

9. **Never behind text.** Copy stays on the page surface. The diorama is a band under the copy or a panel beside it. A scene behind text fails contrast wherever a dark or saturated shape passes under a line.
10. **Decorative only.** The container is `aria-hidden="true"` and draws no text. A sign is a pictogram (a wine glass, a fork and plate), not a word, so there is nothing to translate. The page's real claims, controls and numbers stay in the DOM.
11. **The page owns the story.** A diorama never runs its own clock, captions or plot. When a page tells a sequence (the night of service), the diorama shows the page's current state through props. It never shows a state the page has not reached.
12. **The world is invented and generic.** No real venue, brand, logo, person or address. Draw what the product serves (tables, a host stand, a terrace, a booking on a door) in the product's own nouns.

**Motion rules.** These apply ADR-033 and the [motion policy](../../packages/rialto/docs/motion.md) to this kind of scene.

13. **Durations come from tokens.** Every `animation` and `transition` uses `--rialto-duration-scene`, `-cinematic` or `-ambient`, multiplied in `calc()` where needed. The reduced-motion adapter zeroes these tokens, so reduced motion needs no hand-built `@media (prefers-reduced-motion)` block, and the stylesheet must not contain one. Easing comes from `--rialto-ease-*` (or `linear`).
14. **Every loop ends by itself within 5 seconds.** Iterations × duration ≤ 5s, with no `infinite`. Loops settle on a resting frame: keyframes that start and end at rest, `both` fill, and anything travelling fades out instead of parking. A diorama that needs longer motion needs a visible pause control and an ADR amendment.
15. **Transform and opacity only.** The entrance is layers rising back to front, staggered by a share of a duration token. Ambient motion is sway, bob, a pass of birds or a light coming on. Nothing flashes, and nothing scales from below 0.9 except a wing's flap.
16. **Stagger by phase, not seconds.** A shape that loops has a `phase` from 0 to 1, which becomes a negative `animation-delay` of a token, so loops never move in step and still zero under reduced motion.

**Cost rules.**

17. **Budget the weight.** The model ships in the page's own lazy chunk, and that chunk's `size-limit` entry is updated with the measured size in the same PR. Keep a diorama under about 2,000 shapes. `PaperStreet` has about 1,450.
18. **Share code on the second use.** Helpers (sprig, skyline, shape builders) stay in the first diorama's module until a second diorama needs them. Then move them to a shared module in the same PR as the second diorama.

**Process rules.**

19. **Prototype, then port.** Iterating on a standalone page with literal colours is fine. The port remaps every colour to a tone, replaces any timer with props, and passes every rule here before the first push.
20. **Choose from pictures.** Before the first push, render the diorama in light and dark at the four ADR-055 widths and show the Owner, as ADR-045 does for stickers.

**The checks.**

- `paper-street.test.ts`: layers stack back to front; no shape carries a colour; every tone has a token in the stylesheet and the stylesheet has no raw colour; the build is deterministic; the scene has lights and neon; every duration comes from a token with no hand-built reduced-motion block; and every loop ends within 5 seconds.
- `PaperStreet.test.tsx`: the diorama is `aria-hidden` with no text, and `lit` switches the lights.
- `ShowcaseLanding.test.tsx`: the hero shows the street unlit by day and lit in dark mode.

A new diorama copies these three tests. Rules 3, 6, 9, 11, 12, 15 and 18 to 20 have no automated check, and a reviewer applies them.

## Consequences

- A page can show a recognisable place (a dining room, a host stand, a kitchen pass) without photographs or an illustration pipeline, and it repaints with every theme and Rialto token change at no cost.
- Token changes reach the scenes. A change to a surface, velvet, neon or accent token repaints every diorama, so a token PR should look at the showcase hero.
- Because ambient motion stops within 5 seconds, a diorama is still most of the time. That is deliberate. A scene that should keep moving needs a pause control and an amendment.
- Each new diorama is hand-built in code. The first took a session of iteration on look and layout.
- `SilkFlow` no longer has a user in hospitality. It stays in Rialto for other consumers.

## Alternatives Considered

- **Raster or generated images (PNG, WebP).** Rejected. They cannot follow the theme or take tokens, need a dark copy, and weigh more than the SVG.
- **Lottie or video.** Rejected. The theme cannot repaint either one, reduced motion needs a second asset, and both add a runtime or a large file.
- **Canvas or three.js.** Rejected for this kind of scene. Canvas cannot read `var(--rialto-*)` without resolving tokens at runtime (the Konva exception in the hospitality CLAUDE.md), and three.js is held to an isolated lazy chunk for a reason (ADR-043). Flat paper needs neither.
- **A diorama with its own timer and captions, as in the prototype.** Rejected. It contradicts the page's own sequence, and a loop that never ends needs a pause control.
- **The scene behind the hero copy, as `SilkFlow` was.** Built first and rejected: the subtitle crossed the velvet sign and failed contrast.
- **Infinite ambient loops paused off screen.** Built first and rejected: an observer stops the loop off screen but gives no pause on request, which WCAG 2.2.2 needs past 5 seconds. Bounded loops need neither.

## See Also

- #12003, PR #12004 (the first diorama, `PaperStreet`)
- [ADR-001](ADR-001-rialto-over-tailwind.md) (tokens only), [ADR-025](ADR-025-motion-presets-through-context.md) (reduced motion through context), [ADR-033](ADR-033-expressive-motion-and-atmosphere-repo-wide.md) (expressive motion and its limits), [ADR-043](ADR-043-the-gate-walkthrough-dom-first-three-js-isolated.md) (three.js isolation), [ADR-045](ADR-045-resource-icons-are-hand-drawn-stickers-painted-from-tokens.md) (tones and a picture-first process), [ADR-055](ADR-055-ui-polish-is-measured-at-four-widths-and-ratcheted.md) (four widths)
- `packages/rialto/src/components/bounded-loops.test.ts` (the 5-second rule for Rialto's own loops)

---
id: ADR-070
title: The Landing Hero May Play Its Own Night, With Safeguards
status: active
date: 2026-12-15
---

# ADR-070: The Landing Hero May Play Its Own Night, With Safeguards

Amends [ADR-058](ADR-058-illustrated-scenes-are-paper-dioramas-cut-from-tokens.md) for one case: the hero of the signed-out hospitality landing (#12392). Every other diorama still follows ADR-058 as written.

## Context

ADR-058 ported the Owner's paper-street prototype to the landing under token-only colour, a page-owned clock, no captions in the art, and loops that end within 5 seconds. The result was a street that rested after 5 seconds, under a landing that told the night three times: a hero, nine paper-art steps driven by scroll, and eight text scenes. A fixed time rail jumped from 07:00 back to 15:30, covered body copy, and the page flipped between light and dark as scenes crossed the viewport. The audit of the live page (2026-12-15) found a 17,064px page where scroll drove the animation, the theme and the clock together, and the Owner said the mix looked bad.

The Owner liked the prototype's own animation (the artifact "Tonight, handled — paper-cut hospitality animation") and asked for it on the page. That animation is the thing ADR-058 rejected: a street with its own clock, captions over the art, a continuous dusk, and loops that never end.

## Decision

**The landing hero is one full-width paper street that plays one night on its own clock. Scrolling never moves that clock or the page's light. The scenes below it are plain sections.**

The hero lives in `apps/hospitality/src/components/showcase/paper-night/`. These rules replace the ADR-058 rules named, for this hero only:

1. **Its own clock and captions (replaces ADR-058 rule 11).** The hero holds each scene, glides to the next, and wraps from morning into the next afternoon. Its caption (clock chip, headline, one line) is real DOM outside the `aria-hidden` art, and its headline is the page's one `h1`. The hero carries the app's one "Sign In" button.
2. **An art palette (replaces rules 4 to 6).** The street's paper cross-fades through the day, which a token cannot do, so `night-palette.ts` holds literal colour pairs and mixes them as the clock moves. That file is the only file under `paper-night/` that may hold a hex colour; `paper-night-palette-scope.test.ts` fails any other. Everything outside the art (buttons, the page, the scenes) stays on `--rialto-*` tokens. The CSS holds no literal colour (`style-scales.test.ts` raw-color rule), and gradients are SVG.
3. **Its own sky (replaces rule 7).** The hero paints its own light. The page keeps the visitor's theme from top to bottom, and `onSkyChange` reports that one theme to the shell.
4. **Caption over the art (replaces rule 9).** A scrim under the caption and a text shadow keep it readable over the sky. The Sign In button and the link to the first scene sit in a fixed row above the hour buttons, so they never move when the caption changes.
5. **Text in the art (replaces rule 10).** The sign and the note cards carry words, so they come from the catalogs (`showcase.night.*`) in every locale.
6. **Loops that continue (replaces rule 14), with these safeguards, all pinned by tests:**
   - A visible **Pause / Play** control (WCAG 2.2.2). An hour button still glides the clock to its hour while paused.
   - Every loop stops while the hero is off screen or the tab is hidden: the rAF clock stops and a `data-paused` attribute pauses the CSS loops. The night's own time counts only frames that run, so a pause never skips a scene.
   - **Reduced motion** (resolved through `useMotionPreset()`) shows the first scene still, with Play offered and CSS animation off. An hour button still jumps.
   - Scroll position never feeds the clock, the theme or the animation.
   - Nothing flashes more than 3 times a second.

**Kept from ADR-058.** Stacked SVG layers cut as seeded pure data (`night-shapes.ts`, deterministic, tested without a DOM); a thin component renders it; the art is decorative and `aria-hidden`; the world is invented and generic; transform and opacity for ambient motion; and the cost rule: the lazy chunk's `size-limit` entry is raised in the same PR (12.48 kB measured, limit 13 kB).

## Consequences

- The landing is one animated hero and eight calm sections, 8,671px tall instead of 17,064px. Scroll stays smooth because it drives nothing.
- The hero's paper colours are the one place a token change does not reach. A change to the day or night look edits `night-palette.ts`.
- A hero that runs its own clock needs a pause control and an off-screen stop. A future diorama that wants the same freedom must amend or supersede this ADR; ADR-058 still binds it until then.
- ADR-058's `PaperStreet`, `NightShowcase`, `TimeRail` and `useActiveScene` are removed with this change.
- Rule 20 of ADR-058 (show the Owner light and dark at the four ADR-055 widths before the first push) still applies, and the PR carries those screenshots.

## Alternatives Considered

- **Keep ADR-058 and adapt the art to tokens, a scroll clock and 5-second loops.** Rejected by the Owner: it undoes the continuous dusk and the self-running night that they liked.
- **A scroll-scrubbed pinned scene.** Rejected. It keeps scroll and animation coupled, which is the defect, and is harder to keep smooth on trackpads and phones.
- **Edit ADR-058 in place.** Rejected. It rewrites a two-day-old decision and its history; amending by a new ADR keeps both visible.

## See Also

- #12392 (this change), #12003 and PR #12004 (the first diorama)
- [ADR-058](ADR-058-illustrated-scenes-are-paper-dioramas-cut-from-tokens.md), [ADR-033](ADR-033-expressive-motion-and-atmosphere-repo-wide.md), [ADR-025](ADR-025-motion-presets-through-context.md)
- `apps/hospitality/src/components/showcase/paper-night/` and `apps/hospitality/e2e/showcase-paper-night.spec.ts`

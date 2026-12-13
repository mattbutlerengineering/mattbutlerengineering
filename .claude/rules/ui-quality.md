---
paths:
  - "apps/**/*.{tsx,css}"
  - "packages/rialto/**"
---

# UI quality — the tells the daily loop files

Before writing or changing UI, read [the rubric prose](../../docs/ui-quality/rubric.md)
(`docs/ui-quality/rubric.md`). The `mbe-ui-quality` routine judges every page
against it and files each tell below as an issue — avoid them at the source.
The fix is almost always a rialto token: see `packages/rialto/CLAUDE.md`
§ Token Usage Rules. Also: pick components with the [decision tree](../../packages/rialto/docs/decision-tree/index.md), write text per the [content guide](../../packages/rialto/docs/content/index.md), compose screens per the [patterns](../../packages/rialto/docs/patterns/index.md).

## Agent-built tells — what a generated page looks like

- [ ] `agent-built/unrequested-dark-theme` — no accidental dark canvas; a
      deliberate dark scene is fine on theme tokens with contrast kept.
- [ ] `agent-built/gradient-background` — gradients, glow and atmosphere only
      from rialto tokens (accent as light: the glow/ambient tokens); no raw hex.
- [ ] `agent-built/icon-card-grid` — no grid of icon-in-a-circle cards; show the
      real product (a number, a screenshot, a working component).
- [ ] `agent-built/inter-headline` — headlines in `--rialto-font-display` at the
      `--rialto-text-*` scale, never Inter or the system sans.
- [ ] `agent-built/gray-card-border` — group with `--rialto-space-*` and the
      `--rialto-shadow-*` tiers; a `--rialto-border` rule only where regions
      must separate.
- [ ] `agent-built/three-feature-card-row` — as many items as are true, most
      important given the most room.
- [ ] `agent-built/generic-hero-copy` — name what this product does for whom,
      in its own nouns (tables, covers, reservations, components).

## Accessibility tells

- [ ] `accessibility/non-descriptive-alt` — alt text says what the image means
      here; decorative images get `alt=""`.
- [ ] `accessibility/vague-link-purpose` — no "click here" / "learn more"; the
      link text (or `aria-label`) names the destination.
- [ ] `accessibility/heading-content-mismatch` — each heading titles its
      section; levels stay in outline order.
- [ ] `accessibility/axe-critical`, `accessibility/axe-serious`,
      `accessibility/axe-moderate`, `accessibility/axe-minor` — zero axe
      violations at any impact, `color-contrast` included: use the
      contrast-checked text tokens, keep content inside `<main>` and landmarks.

Bugs (`bugs/blank-render`, `bugs/unhandled-error`, `bugs/dead-in-app-link`,
`bugs/failed-request`) are detected mechanically; every route must render
content or an actionable error state, and every in-app link must match a route.

## Layout and responsive — measured, not eyeballed

Decisions: [ADR-054](../../docs/adr/ADR-054-controls-in-a-row-share-a-height-from-the-size-tokens.md)
(sizes) and [ADR-055](../../docs/adr/ADR-055-ui-polish-is-measured-at-four-widths-and-ratcheted.md)
(the audit). Look at every changed screen at 375, 768, 1024 and 1440 wide, with
the 150-row stress data, before opening the PR.

- [ ] Controls on one row share a size token (`sm`/`md`/`lg`); no literal control
      height in app CSS. Rialto `Button` and `Input` already read the tokens.
- [ ] Touch widths (1024 and under): every control at least 44px; text at least
      12px (`--rialto-text-xs` is the floor; keycap hints excepted).
- [ ] A time, a name and a status never share one wrapping line on a phone: one
      per line or per cell.
- [ ] No orphans: a wrapped row never strands one item alone (a button under a
      two-field row, one stat card on its own line). Re-balance with a grid.
- [ ] Lists survive 150 rows and a 60-character name: the page scrolls, long text
      wraps or truncates with `data-truncate`, nothing is clipped in a fixed box.
- [ ] Tablet is a real layout. 768 is not a stretched phone or a squeezed
      desktop; check the sidebar leaves the content a usable width.
- [ ] Run `pnpm --dir apps/hospitality responsive:check` before a UI PR. A
      count above `e2e/responsive-budget.json` fails; lower the budget when a
      fix drops a count (`node scripts/responsive-check.mjs --write`).

## Motion — not screenshot-judged, still a defect in review

Policy: [`motion.md`](../../packages/rialto/docs/motion.md). Not `rubric.json`
tells (a still image can't show them); avoid them and flag them in review.

- [ ] Animation on a 100+/day action (command palette, shortcuts, typing, tab
      switch) — make it instant or an opacity-only fade.
- [ ] Ambient loop beside a field someone is filling in, a loop over 5s with no
      pause (offscreen: paused), or a flash over 3/s (WCAG 2.2.2, 2.3.1).
- [ ] Scale from below 0.9 — start at 0.9+ with opacity; press scale 0.97-0.98.
- [ ] Hand-built reduced-motion fallback — resolve through `useMotionPreset()`.

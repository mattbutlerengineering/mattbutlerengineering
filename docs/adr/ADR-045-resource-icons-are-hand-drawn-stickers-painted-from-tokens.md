---
id: ADR-045
title: Resource Icons Are Hand-Drawn Stickers Painted From Tokens
status: active
date: 2026-11-30
---

# ADR-045: Resource Icons Are Hand-Drawn Stickers Painted From Tokens

> **Amended by [ADR-071](ADR-071-every-concept-wears-its-own-sticker-one-icon-language-in-the-app.md)** in scope only: stickers are for every term or concept the app names, not for resources alone, and `UtilityIcon` may no longer be a concept's icon. The drawing, meaning and process rules below stay in force.

## Context

The 21 resource chips shipped on 2026-11-30 (#10691) as lucide line icons, scaled to 12 of 24 units inside a tinted circle, square or hexagon. Strokes landed near 0.83px on a 20px chip. The Owner could not name the chips without their labels (#10697).

The first replacement kept the same idea and failed the same way. It redrew every glyph by hand as a solid shape cut out of a solid frame. The Owner's verdict was "these still look like the same icons": new paths inside the same frame and the same single colour read as the old set.

The set that was accepted (#10729) changed the idea, not the paths. The Owner chose it from a sheet of three directions drawn for four resources, then corrected single drawings from a sheet of all 21 at true size.

## Decision

**A resource's icon is a sticker: a hand-drawn, multi-colour object with a thick ink outline and a hard offset shadow, no frame, painted only from tokens.**

**Drawing rules.**

1. **Hand-drawn, one per resource.** Each resource has one drawing in `apps/hospitality/src/resource-identity/stickers/`, listed in `STICKERS: Record<ResourceId, …>` so a missing resource fails `tsc`. No icon library supplies a resource icon.
2. **One grid, constant pixel lines.** Stickers are drawn on a 48 unit grid. Strokes do not scale with the chip: the outer outline is 1.5px and inner detail is 1.1px at every chip size, with round joins (`vector-effect: non-scaling-stroke`). Nothing in a drawing is thinner than the inner detail.
3. **No frame.** The object's own silhouette is the mark. A sticker never sits inside a circle, square, hexagon or badge.
4. **Hard shadow from the chip.** `ResourceChip` draws the shadow as the sticker again in ink, offset 2 units right and 2.5 down inside the svg. It scales with the rendered size at every breakpoint and needs no CSS filter. A drawing never draws its own shadow.
5. **Colour only through tone classes.** A drawing names tones (`own`, `pale`, `deep`, `orange`, `blue`, and so on) through `tone()`. The tones resolve to the resource's own identity slot and to rialto's `--rialto-neon-*` tokens. A drawing holds no colour value and no `fill` or `stroke` attribute other than `none`.
6. **Bright fills in both themes; ink and paper follow the page.** Fills always use the dark-theme palette, which is the bright one. The outline, the shadow and the paper areas take `--rialto-text-primary` and `--rialto-surface-elevated` from the page.
7. **Decorative.** The chip is `aria-hidden` and stands beside the resource's name. A sticker never replaces a label.

**Meaning rules.**

8. **Draw the thing a venue would point at.** The picture shows what the resource is or does, not a generic symbol near it. Availability is a tape chart, not a switch. Deposit is a banknote under a padlock, because it is money the booking requires.
9. **Related resources share a motif.** A resource that is several of another repeats that drawing: Venue group is the Venue shopfront, twice. Variants of one concept share a base and differ by a mark at top right: Regular, Seasonal and Special hours are the same clock, bare, with a sun, and with a sparkle. A resource that acts on another carries that drawing with a badge at bottom right: Reservation is the Availability tape chart with a tick, and Waitlist is the same chart with a stopwatch.
10. **Unrelated resources differ in silhouette.** Two resources with no relation never share an outline and differ only by an inner detail.
11. **Anatomy holds.** Parts of one object touch or overlap as they would in life. A head sits on its shoulders.

**Process rules.**

12. **Choose a direction from pictures.** Before a set is drawn or restyled, mock at least three different visual directions for four resources, enlarged and at true 32px and 20px, on light and dark. The Owner picks from the sheet. A text description of a style is not a choice.
13. **A restyle changes the idea.** If the Owner rejects a set as looking the same, new paths in the same container and palette will be rejected again. Change the container, the colour model or the rendering.
14. **Review the whole set at the chip sizes before the first push.** Render `/dev/identity-sheet` (chips at 32px), then set the chips' `width` and `height` to 24 and 20 in devtools and look again, in both themes. Show the Owner. Redraw what the Owner names, then push once.

**The checks.**

- `stickers/index.test.tsx`: every resource has a drawing, all 21 differ, and no drawing carries a literal colour.
- `ResourceChip.test.tsx`: the chip draws the sticker on the 48 grid, draws no frame, and scales the shadow with its size.
- `no-hardcoded-identity.test.ts`: nothing outside `resource-identity/` names a slot or reads an identity token.

Rules 8 to 14 have no automated check. A reviewer applies them from the identity sheet.

## Consequences

- A new resource costs one hand-drawn sticker and one `STICKERS` entry. There is no library to fall back on.
- Sticker fills depend on the dark-theme token values. The neon token description now says stickers fill with them, but a change to `--rialto-neon-*` or to the dark identity strokes repaints every sticker in both themes.
- A light scope nested inside a dark one (the dev sheet in a dark app, the nav sky, the showcase landing's sky) keeps the bright fills: rialto emits a dark-island identity rule, `[data-theme="dark"] [data-theme="light"] [data-theme="dark"] [data-identity]`, for that chain.
- A resource's hue no longer fills its chip. The per-resource hue still drives the page tint and the `Card` edge, and tints the sticker's `own` tone.
- Rialto no longer carries the `identity` icon category, the frame stroke-width token or the glyph token.
- Learned recall of the stickers without labels is still unmeasured (#10697).

## Alternatives Considered

- **Keep lucide, enlarge and thicken.** Rejected by the Owner in favour of a custom set. Generic glyphs were the cause of the look-alike pairs.
- **Solid frame with a cut-out glyph.** Built and rejected: it read as the same icons.
- **Dimensional objects with light and shade.** Rejected. Pale parts vanished on a light sidebar at 20px.
- **Gold line emblems on jewel-tone medallions.** Rejected. At 20px the line work blurred and the medallions looked alike.
- **A literal sticker palette in hex.** Rejected. Rialto allows no raw colour values, and the neon tokens already supply the range.

## See Also

- #10729 (this change), #10691 (the first chips), #10697 (recall pass)
- `apps/hospitality/src/resource-identity/stickers/`, `ResourceChip.tsx`
- [ADR-035](ADR-035-mid-tone-surfaces-are-data-surface-token-scopes.md) (`data-surface` scopes, the pattern behind `data-identity`)

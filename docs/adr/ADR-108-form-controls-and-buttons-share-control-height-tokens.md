---
id: ADR-108
title: Form Controls and Buttons Share Control-Height Tokens
status: active
date: 2027-01-02
---

# ADR-108: Form Controls and Buttons Share Control-Height Tokens

Amends [ADR-054](ADR-054-controls-in-a-row-share-a-height-from-the-size-tokens.md) rule 1. Touch floor (rule 2) stays.

## Context

On Hospitality Activity (`/hospitality/activity`, #15739) the filter row put an Actor `Select` next to From/To date fields and a Search `Input`. Measured in Chromium on 2027-01-02: Select 36px, native `input type=date` 42px, Search 40px, default Button 34px. The row used `align-items: end`, so the shorter Select dropped its label below the others.

ADR-054 left desktop `Button` and `Input` at their padding-and-line-height size so availability pages stayed inside their height budgets. Tokens `--rialto-button-{md,lg}-height` (40/48) and `--rialto-input-sm-height` (32) existed, but most controls did not read a shared height, so a row of "default" controls still drifted.

## Decision

1. **One scale.** `--rialto-control-sm-height: 32px`, `--rialto-control-md-height: 40px`, `--rialto-control-lg-height: 48px`. `--rialto-control-touch-min: 44px` is the coarse-pointer floor. Existing `--rialto-button-*-height` and `--rialto-input-*-height` names alias the same values.
2. **Same size, same box.** Every single-line form control of a given size sets `block-size` and `min-block-size` from that size's token. A single-line Button uses the token as `min-block-size` so it renders at that height, and leaves `block-size` auto so a card or row Button whose content wraps can grow. IconButton is a square of the same token. Defaults are `md`. SegmentedControl's track uses the token. Combobox and TagsInput use the token as `min-block-size` so chips can wrap. TextArea's minimum is two `md` heights. PinInput cells are squares (`aspect-ratio: 1`) one step above the control of the same size: `sm` prefers the `md` token (40px), `md` the `lg` token (48px) and `lg` 56px; they shrink with the card on a narrow screen.
3. **Native quirks.** `Input` `type=date|time|datetime-local|month|week|search` and any native `<select>` reset `appearance`, keep the token height, and normalize WebKit datetime edit padding so Safari, Chrome and Firefox match.
4. **Labels in a row.** A horizontal field row aligns to the start of each field (`align-items: start`), so labels share one top edge. Helper text and errors sit under the control and do not change the control height.
5. **Touch floor unchanged.** Under `(pointer: coarse)`, every size is at least `--rialto-control-touch-min` (44px), and a size already above it (`lg`, 48px) keeps its own height. SegmentedControl applies the floor to each segment, the actual target, so its track is taller there; a TagsInput with chips grows around the chip's 44px dismiss button.
6. **Enforce.** A Playwright test renders every control and button at each size, in light and dark, and asserts identical bounding-box heights. `scripts/check-control-heights.mjs` (in `pnpm repo-audit` and `pnpm lint:css`) rejects a hard-coded `height` / `min-height` / `block-size` / `min-block-size` or vertical padding on those control selectors.

## Consequences

- Default desktop controls move onto 40px: Select 36→40, date 42→40, Button 34→40, IconButton 36→40. Dense staff pages grow by a few pixels per row. That is the cost of a level filter bar.
- ADR-054's "mouse density is unchanged" no longer holds for Button and Input. Rows still pick one size token.
- Rialto source changed, so a patch changeset ships with it.
- Visual baselines that include these controls will move; merging approves them.

## Alternatives Considered

- **Keep ADR-054 desktop density and fix Activity in page CSS.** The next mixed row drifts again. The cause is unread shared heights.
- **A single 44px height on desktop.** Too tall for dense staff screens; 40px `md` already matches the current Input.
- **`min-block-size` only, no `block-size`.** Native date inputs and Select line-height still produced 36 vs 42. A set `block-size` is what makes the bounding boxes equal.

## See Also

- [ADR-054](ADR-054-controls-in-a-row-share-a-height-from-the-size-tokens.md), [ADR-073](ADR-073-joined-controls-share-a-surface-contract.md), [ADR-098](ADR-098-a-component-token-exists-only-if-it-is-read.md), `packages/rialto/src/tokens/component-tokens.css`.

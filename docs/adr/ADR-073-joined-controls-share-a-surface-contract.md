---
id: ADR-073
title: Joined Controls Share a Surface Contract
status: active
date: 2026-12-22
---

# ADR-073: Joined Controls Share a Surface Contract

Builds on [ADR-050](ADR-050-hospitality-styles-use-tokens-for-every-scale.md) and [ADR-054](ADR-054-controls-in-a-row-share-a-height-from-the-size-tokens.md).

## Context

`InputGroup` visually joins adjacent form controls (`Input`, `Select`, `Button`, `IconButton`, and native elements) into a single row by stripping interior radii and collapsing adjacent borders.

In practice, the joined controls have different DOM structures:

- `Button` (and `IconButton`) renders `<button>` directly as a child of `InputGroup`.
- `Input` wraps its `<input>` inside `<div.wrapper><div.inputContainer><input>`.
- `Select` wraps its trigger inside `<div.wrapper><button[role="combobox"]>`.
- `DisabledTooltip` / `Tooltip` can add another wrapper around any disabled control with a `disabledReason`.

Because `InputGroup.module.css` previously styled only `.group > *`:

- Interior border radii stayed at `6px` on the painted `<input>` and `<button[role="combobox"]>` surfaces, leaving pinched `)(` seams between joined controls.
- Nested controls kept their own intrinsic heights instead of stretching to the row height (for example, `Select` rendered shorter than `Input`).
- Outer drop shadows on `Select` triggers and `Button` elements bled across the `-1px` border overlap onto adjacent recessed inputs.
- Pressed buttons translated vertically (`translateY(1px)`), visually detaching from the joined seam.
- Ghost buttons had transparent borders, leaving an open outer edge when joined.
- Hover and error borders were covered by later siblings in DOM order.

## Decision

Define a joined-control surface contract owned by `InputGroup.module.css` without changing standalone desktop control heights (preserving [ADR-054](ADR-054-controls-in-a-row-share-a-height-from-the-size-tokens.md)):

1. **Explicit control slot marker (`data-rialto-group-control`).** Joinable Rialto primitives mark their painted control surface:
   - `Input`: `data-rialto-group-control="input"` on the `<input>` element.
   - `Select`: `data-rialto-group-control="select"` on the `<button role="combobox">` trigger element.
   - `Button`: `data-rialto-group-control="button"` (or `"button-ghost"` when `variant="ghost"`) on the `<motion.button>` element (covering `IconButton` automatically).

   `InputGroup` targets this marker (plus direct native children) instead of broad element selectors that could accidentally match in-field `endIcon` buttons inside `Input`.

2. **Logical corner radii and single seam.** Strip `border-radius: 0` on direct children and `[data-rialto-group-control]` surfaces (with specificity high enough to beat component module rules regardless of stylesheet order). Restore `var(--rialto-radius-default)` only on the outer start corners of `:first-child` and outer end corners of `:last-child` using logical properties (`border-start-start-radius`, `border-end-start-radius`, `border-start-end-radius`, `border-end-end-radius`), collapsing double borders with `margin-inline-start: -1px`.

3. **Cross-axis stretch through wrappers.** Any direct child or intermediate wrapper inside `.group > *` containing `[data-rialto-group-control]` becomes a vertical flex container (`display: flex; flex-direction: column`), nested intermediate wrappers take `flex: 1 1 auto`, nested `[data-rialto-group-control]` surfaces take `flex: 1 1 auto; block-size: 100%`, and direct `[data-rialto-group-control]` surfaces take `block-size: auto` so `Select`, `Input`, `Button`, and `IconButton` share one exact height in a joined row.

4. **Unified elevation, press stability, and 4-tier seam layering.**
   - Suppress resting and hover outer drop shadows on joined selects and buttons, and restore `var(--rialto-shadow-focus)` with a transparent forced-colors outline on `:focus-visible` and `[data-open="true"]`, keeping recessed inset shadows intact.
   - Give joined ghost buttons `border-color: var(--rialto-border)` so the group edge closes cleanly.
   - Neutralize CSS `:active` vertical translation (`transform: none`) on joined buttons so the seam stays aligned on press.
   - Stack joined siblings in four explicit tiers: `z-index: 0` (rest), `1` (error via `:has([aria-invalid="true"])`), `2` (`:hover`), and `3` (`:focus-within` / `:has([data-open="true"])`).

Enforced by `packages/rialto/src/components/InputGroup/InputGroup.test.tsx` and `apps/rialto-web/e2e/input-group-narrow.spec.ts`.

## Consequences

- `Input`, `Select`, `Button`, and `IconButton` join seamlessly with flat interior seams, matching heights, and clean outer radii in both LTR and RTL.
- Standalone desktop control heights remain unchanged, staying compliant with ADR-054.
- Adding a future joinable Rialto control requires only emitting `data-rialto-group-control` on its painted surface.
- `data-rialto-group-control` adds a few bytes per component bundle (checked by `pnpm --filter @mattbutlerengineering/rialto size:check`).

## Alternatives Considered

- **React context (`InputGroupContext`).** Rejected: adds provider/render overhead, forces every child to opt into context, and does not work for native elements or wrappers like `DisabledTooltip`.
- **Broad `:global(button)` descendant selectors.** Rejected: collides with secondary buttons nested inside `Input`'s `endIcon` slot (for example clear or password-reveal buttons).
- **Fixed desktop `min-block-size` on `Input`, `Select`, and `Button`.** Rejected: violates ADR-054 and expands standalone form rows across the app.

## See Also

- [ADR-050](ADR-050-hospitality-styles-use-tokens-for-every-scale.md)
- [ADR-054](ADR-054-controls-in-a-row-share-a-height-from-the-size-tokens.md)
- `packages/rialto/docs/components/InputGroup.md`

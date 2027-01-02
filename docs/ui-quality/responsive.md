# Layout and responsive checklist

Decisions: [ADR-108](../adr/ADR-108-form-controls-and-buttons-share-control-height-tokens.md)
(shared control heights), [ADR-054](../adr/ADR-054-controls-in-a-row-share-a-height-from-the-size-tokens.md)
(touch floor) and [ADR-055](../adr/ADR-055-ui-polish-is-measured-at-four-widths-and-ratcheted.md)
(the audit). Look at every changed screen at 375, 768, 1024 and 1440 wide, with
the 150-row stress data, before opening the PR.

- [ ] Controls on one row share a size token (`sm`/`md`/`lg`); no literal control
      height in app CSS. Same size means the same rendered height
      (`--rialto-control-sm-height` 32px, `md` 40px, `lg` 48px). Touch gets 44px.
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
- [ ] Two controls or cards never sit under 4px apart, except joined controls
      ([ADR-086](../adr/ADR-086-dashboard-pages-share-one-rhythm-and-three-widths.md)).
- [ ] Run `pnpm --dir apps/hospitality responsive:check` before a UI PR. A
      count above `e2e/responsive-budget.json` fails; lower the budget when a
      fix drops a count (`node scripts/responsive-check.mjs --write`).

Feedback states (loading, success, failure): [ADR-057](../adr/ADR-057-loading-success-and-failure-have-one-pattern-each.md).

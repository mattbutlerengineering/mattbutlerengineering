---
"@mattbutlerengineering/rialto": patch
---

Fix `InputGroup` styling under the joined-control surface contract (ADR-073): strip interior radii on wrapped `Input`/`Select` surfaces, stretch joined controls to a single shared height, suppress resting drop shadows across the seam, neutralize active-press offset on joined buttons, give joined ghost buttons a border, and layer error/hover/focus borders in order. Bumps the `Button (subpath)` `size-limit` from `900 B` to `920 B` (`916 B` measured with `data-rialto-group-control`).

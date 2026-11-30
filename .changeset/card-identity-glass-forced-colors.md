---
"@mattbutlerengineering/rialto": patch
---

`Card` `identity` now draws its 4px inline-start edge on the `glass` variant too (no layout shift), and under `forced-colors: active` the edge is painted in `CanvasText` instead of vanishing.

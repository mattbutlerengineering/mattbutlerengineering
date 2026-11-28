---
"@mattbutlerengineering/rialto": patch
---

Lighten the dark theme `--rialto-error` from `#e06050` to `#e2695a` so error text clears 4.5:1 on `surface-elevated` (4.21 before, 4.52 now) and stays above 4.5:1 on `surface` (5.18). `token-contrast.test.ts` now checks every status token on all four surfaces in both themes.

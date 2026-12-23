---
"@mattbutlerengineering/rialto": patch
---

Give each `Spinner` instance a unique SVG `<linearGradient>` ID via `useId()` and bind the trace path's `stroke` attribute to it, avoiding duplicate DOM IDs when multiple spinners mount concurrently.

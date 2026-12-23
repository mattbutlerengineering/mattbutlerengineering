---
"@mattbutlerengineering/rialto": patch
---

Move keyboard focus programmatically to the `ErrorBoundary` default fallback container (`tabIndex={-1}`) on render error so keyboard and screen-reader users remain anchored on the recovery UI and can Tab directly to the refresh button.

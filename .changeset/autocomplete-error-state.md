---
"@mattbutlerengineering/rialto": patch
---

Autocomplete now supports an `error` prop (matching Input/Select): it sets `aria-invalid` on the input and renders the hint as an alert region, so invalid-state errors are announced to assistive tech instead of only shown visually.

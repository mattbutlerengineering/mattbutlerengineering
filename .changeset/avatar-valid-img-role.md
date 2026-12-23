---
"@mattbutlerengineering/rialto": patch
---

Expose `role="img"` with `aria-label` on labeled `Avatar` initials and fallback icon elements (relying on native `<img alt>` when an image loads) instead of putting `aria-label` on the roleless outer `<div>` wrapper.

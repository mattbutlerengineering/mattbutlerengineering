---
"@mattbutlerengineering/rialto": patch
---

Badge no longer accepts the inert `color` attribute: `BadgeProps` omits it, so `<Badge color="red">` fails typecheck instead of silently rendering the neutral style. Use `variant`.

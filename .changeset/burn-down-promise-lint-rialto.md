---
"@mattbutlerengineering/rialto": patch
---

Fixed floating-promise lint violations in FlipDot's sound hook and useScrollReveal by marking the already fire-and-forget AudioContext and animation-control calls with `void` (#12255). No behavior change.

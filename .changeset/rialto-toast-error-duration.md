---
"@mattbutlerengineering/rialto": patch
---

Default `error` toasts to 8000 ms (keeping 4000 ms for other variants and preserving explicit `duration` overrides), fall back to the default on negative or non-finite durations, and mark decorative toast SVG icons `aria-hidden="true"`.

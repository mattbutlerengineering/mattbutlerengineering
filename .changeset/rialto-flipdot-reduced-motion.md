---
"@mattbutlerengineering/rialto": patch
---

Render plain static dot elements instead of Framer Motion `motion.div` nodes in `FlipDot` when `prefers-reduced-motion` is active, avoiding per-dot animation overhead on large boards.

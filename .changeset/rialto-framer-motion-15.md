---
"@mattbutlerengineering/rialto": minor
---

Rialto now accepts `framer-motion` 15 as a peer (`^12 || ^13 || ^14 || ^15`). On 15 the `motion` component is about 4 kB brotli larger, exiting `AnimatePresence` children are `inert`, and a mount `opacity: 0` renders as `0.001`, so do not test for an exact `"0"`.

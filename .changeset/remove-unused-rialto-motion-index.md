---
"@mattbutlerengineering/rialto": patch
---

Remove the unused `src/motion/index.ts` barrel file (the `./motion` subpath export continues to resolve to `dist/lib/motion.js`).

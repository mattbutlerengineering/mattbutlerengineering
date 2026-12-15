---
"@mattbutlerengineering/rialto": patch
---

Fixed `ChatPanel`: starting a new chat after a teammate handoff (#12053) left the composer disabled and the handoff card showing forever, with no way back short of a page reload. `handleNewChat` now also clears `handoffPhase`.

---
"@mattbutlerengineering/rialto": patch
---

`ChatPanel`: a write waiting for confirmation in one panel is noted as cancelled when another panel with the same `storageKey` sends a message past it, so the model's history learns the outcome.

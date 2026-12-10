---
"@mattbutlerengineering/rialto": patch
---

ChatPanel keeps the server's trace id on each reply it streamed (`ChatMessage.traceId`), from a `trace` line, and never sends it back.

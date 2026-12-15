---
"@mattbutlerengineering/rialto": patch
---

Added a handoff to ChatPanel (#12053): with `onHandoff` and `handoffDraft`, staff can hand a conversation to a manager. A confirm step shows the reason, summary and suggested next step first; once sent, the composer stops and the panel shows who it waits for. A failed handoff keeps the composer on and shows an error. New `HandoffCard` export, with en-US, es-MX and fr-CA strings.

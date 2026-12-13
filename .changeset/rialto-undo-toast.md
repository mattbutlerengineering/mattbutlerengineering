---
"@mattbutlerengineering/rialto": minor
---

New `UndoToast`, and `ChatPanel` prop `onUndo` plus an optional `undoableUntil` on a save report: "Agent saved X" with Undo and a stated window, only when the host can undo and the server says the write is undoable (#12020). Without them, nothing changes.

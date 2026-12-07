---
"@mattbutlerengineering/rialto": patch
---

`ChatPanel` takes an `open` prop (default `true`) that it passes to its drawer, so closing releases the focus trap and scroll lock while the conversation and draft are kept. `ProposalCard` takes `initialEdits` and `onEditsChange` so a host that unmounts it can restore its edits.

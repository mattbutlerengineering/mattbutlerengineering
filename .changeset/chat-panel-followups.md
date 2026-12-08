---
"@mattbutlerengineering/rialto": patch
---

ChatPanel follow-ups (#11468, #11484): the log keeps a reader's place after a small upward scroll, follows the result of Confirm and Cancel, and stays at the end as the composer grows. The composer is also capped at 8rem and the log's focus ring has room in a clipping host. A refused tool no longer points at a page that may not exist. While another chat is saving, Confirm and Retry say why they are disabled (new message key `chatHeldElsewhere`, new `ProposalCard` prop `heldReason`) and a card no longer shows a loading state. A chat remounted during a confirmed write no longer reports it as not saved while it is still in flight, and records that it was not if it ends that way, for a confirm-bar write too.

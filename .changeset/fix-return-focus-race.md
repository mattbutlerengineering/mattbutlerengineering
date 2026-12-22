---
"@mattbutlerengineering/rialto": patch
---

Add an opt-in `preserveMovedFocus` option to `useReturnFocus` (enabled in `Popover`) so closing a popover or date picker does not steal focus back to the trigger when focus has already moved to another control before the restore frame runs.

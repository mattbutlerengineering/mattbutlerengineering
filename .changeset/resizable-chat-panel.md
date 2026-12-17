---
"@mattbutlerengineering/rialto": patch
---

Drawer and ChatPanel take an opt-in `resizableStorageKey`: a drag handle on the inner edge sets the width (320px up to `min(720px, 60vw)`), with arrow-key steps of 16px, Home and End, and double-click to reset. The width is kept in localStorage under that key. New message key `resizeDrawer`.

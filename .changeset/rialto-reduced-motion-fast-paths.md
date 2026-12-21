---
"@mattbutlerengineering/rialto": patch
---

Optimize `useFocusTrap`, `Popover`, `Card`, `Button`, `Checkbox`, `Radio`, `Select`, `Dialog`, `Drawer`, `Alert`, `Toggle`, and `Tooltip` by memoizing ancestor visibility checks, skipping closed popover layout reads, and rendering plain elements under `prefers-reduced-motion` (and non-tilting `Card`s).

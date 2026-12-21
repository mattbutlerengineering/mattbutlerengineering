---
"@mattbutlerengineering/rialto": patch
---

Optimize `useFocusTrap`, `Button`, `Checkbox`, `Radio`, `Select`, `Dialog`, `Drawer`, `Alert`, `Toggle`, and `Tooltip` by memoizing ancestor visibility checks, short-circuiting initial focus discovery, and rendering plain elements when `prefers-reduced-motion` is active on mount.

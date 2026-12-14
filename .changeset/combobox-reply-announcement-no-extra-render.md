---
"@mattbutlerengineering/rialto": patch
---

`useReplyAnnouncement` (ChatPanel) and `Combobox`'s controlled-value sync no longer derive state inside a `useEffect`; both now update during render, so a value change lands in the same commit instead of a render behind it. No prop or behavior change for consumers.

---
"@mattbutlerengineering/rialto": patch
---

ChatPanel shows a button when the agent offers to open a page (the `navigation` stream event). The host handles the tap through the new `onNavigate` prop; the panel never navigates by itself.

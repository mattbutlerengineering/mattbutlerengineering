---
"@mattbutlerengineering/rialto": patch
---

ChatPanel no longer announces streamed text chunk by chunk. The message list is a labelled `group` instead of a live `log`, and one status region says "Generating reply" (or the running tool step) while the agent works and "Reply ready" once. Each message is an `article` named "You said" or "Agent said". Hosts that looked the list up by `role="log"` must use `role="group"` with the name "Chat" (#11999).

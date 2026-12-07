---
"@mattbutlerengineering/rialto": patch
---

`ChatPanel` queues a message sent while a reply is streaming and sends it when the reply finishes. If the reply is stopped, fails or ends on a proposed write, the message goes back in the input.

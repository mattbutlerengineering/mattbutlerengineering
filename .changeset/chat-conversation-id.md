---
"@mattbutlerengineering/rialto": patch
---

`useChatStream` sends one `conversationId` (a UUID per mounted chat) with every request, so a server can group the turns of a conversation.

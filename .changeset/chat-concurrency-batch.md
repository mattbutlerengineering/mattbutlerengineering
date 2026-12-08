---
"@mattbutlerengineering/rialto": patch
---

ChatPanel: confirming a second proposal no longer aborts the write in flight. While one chat's confirmed write is in flight, other chats on the same `storageKey` do not send, confirm or retry. Disabled New chat and Send now say why.

`useChatStream` returns a new `isConfirmingElsewhere`; `confirmAction` does nothing while a reply streams; `send` hands its text to `onQueueReturned` when another chat is saving. New message keys: `chatSaving`, `chatSavingElsewhere`.

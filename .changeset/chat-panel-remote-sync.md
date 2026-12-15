---
"@mattbutlerengineering/rialto": patch
---

ChatPanel takes an optional `remote` adapter that keeps the conversation in a stored copy: a reload or another device shows the same chat, a pending proposal resumes pending, an unconfirmed write resumes as unconfirmed and is never sent again, and earlier messages load on request (#12063). Adds the `earlierMessages` message key, so the es-MX locale budget rises from 3.41 kB to 3.43 kB and the fr-CA budget from 3.63 kB to 3.64 kB.

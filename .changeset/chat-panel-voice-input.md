---
"@mattbutlerengineering/rialto": minor
---

ChatPanel gains an opt-in `voiceInput` prop (#12052): a microphone button in the composer for dictation. It appears only where the browser can listen, uses a 44px target, has no motion of its own, and is operable from the keyboard. What is heard lands in the composer for staff to review; nothing is sent. Adds `voiceStart`, `voiceStop`, `voiceListening`, `voiceBlocked` and `voiceFailed` messages (en-US, es-MX, fr-CA).

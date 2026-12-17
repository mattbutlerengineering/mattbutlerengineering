---
"@mattbutlerengineering/rialto": patch
---

`ToastProvider` now memoizes its context value, so a re-render elsewhere in the app no longer reconstructs a new `{ toast, dismiss }` object and re-renders every `useToast()` consumer.

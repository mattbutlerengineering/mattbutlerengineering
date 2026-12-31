---
"@mattbutlerengineering/rialto": patch
---

Button: `isLoading` now sets `aria-disabled` instead of native `disabled`, so a focused button keeps focus. It still ignores click and keyboard activation and does not submit its form. A focused `aria-disabled` Button also shows its focus ring.

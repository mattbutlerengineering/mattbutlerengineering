---
"@mattbutlerengineering/rialto": patch
---

Support multi-character `one-time-code` autofill in `PinInput` (removing `maxLength={1}` and spreading valid characters across cells), ignore invalid-only pastes and events while `disabled`, and normalize non-positive `length` values.

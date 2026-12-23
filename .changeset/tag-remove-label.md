---
"@mattbutlerengineering/rialto": patch
---

Add optional `removeLabel` prop to `Tag` for custom dismiss button accessible names, and fall back to `title` or localized dismiss text instead of `String(children)` when a non-string child is passed.

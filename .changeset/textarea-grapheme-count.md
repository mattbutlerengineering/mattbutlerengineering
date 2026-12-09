---
"@mattbutlerengineering/rialto": patch
---

TextArea's character counter, screen-reader status, and over-limit state count user-perceived characters (grapheme clusters), so an emoji counts as one. The limit stays a soft limit: the native `maxlength` attribute counts UTF-16 code units and is not applied.

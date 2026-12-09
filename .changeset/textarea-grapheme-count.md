---
"@mattbutlerengineering/rialto": patch
---

TextArea can count user-perceived characters (grapheme clusters) when `countGraphemes` is set, so an emoji counts as one. The default stays UTF-16 code units, matching `String.length` and Zod `.max()`. The limit stays soft: the native `maxlength` attribute is not applied.

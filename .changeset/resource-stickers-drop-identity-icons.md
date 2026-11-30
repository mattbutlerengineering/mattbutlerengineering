---
"@mattbutlerengineering/rialto": patch
---

Remove the `identity` icon category (21 lucide concepts), the `--rialto-identity-stroke-width` token and the `--rialto-identity-glyph` token. The hospitality app now draws its own resource stickers and reads none of them. Add a `[data-theme="dark"] [data-theme="light"] [data-theme="dark"] [data-identity]` rule so a dark island inside a light island inside a dark page keeps its dark identity colours. Note in the neon token description that stickers fill shapes with them. The `[data-identity]` colour scopes and `Card`'s `identity` prop are unchanged.

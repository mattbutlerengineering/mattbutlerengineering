---
"@mattbutlerengineering/rialto": patch
---

`registry.json` now carries each prop's `default` (from JSDoc `@default`) and allowed `values` (literal unions, type aliases expanded), plus `keyboard` and `focus` for components tagged `@keyboard` and `invalidCombinations` from `@invalid`. Interactive components document their keys, every entry has a description, and look-alike components say what they are not for.

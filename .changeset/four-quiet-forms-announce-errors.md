---
"@mattbutlerengineering/rialto": patch
---

Checkbox, RadioGroup, FileUpload and ImageUpload now announce their validation error text to screen readers (`role="alert"`), matching the announcement shape every other field component already uses. Previously the error text was visible but silent to assistive tech.

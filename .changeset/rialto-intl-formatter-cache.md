---
"@mattbutlerengineering/rialto": patch
---

Cache `Intl.DateTimeFormat` instances in Calendar, DatePicker, and TimePicker date/time helpers to avoid repeated formatter construction.

---
"@mattbutlerengineering/rialto": patch
---

Calendar previous and next month controls, and keyboard month changes, stay inside `min` and `max` even when `isDateDisabled` decides which days are disabled. An empty calendar whose `max` is in the past now opens on that month, with or without a predicate.

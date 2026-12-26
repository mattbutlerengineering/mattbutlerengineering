---
"@mbe/reservations-service": patch
"@mbe/hospitality": patch
"@mbe/types": patch
---

Confirmation and reminder emails now honor the venue switches, and Settings shows both. Unset means on; SMS reminders are unaffected. A venue that already saved `false` stops receiving those emails on release (#13791).

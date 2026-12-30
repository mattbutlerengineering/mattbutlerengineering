---
"@mbe/reservations-service": patch
---

A booking records the hold it was made from. A retried confirm is now answered with that hold's own booking, never with another one from the same session.

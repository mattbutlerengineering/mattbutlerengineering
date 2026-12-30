---
"@mbe/reservations-service": patch
---

Every table upgrade fee is checked with Stripe until it is settled, however long an outage lasts. Activity no longer says "Partially Refunded" when a failed fee charge is undone (#14965, #14930).

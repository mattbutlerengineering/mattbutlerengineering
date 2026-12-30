---
"@mbe/reservations-service": patch
---

fix(reservations): retrying a partial deposit refund that the guest's bank rejected sends the money again, instead of repeating Stripe's old answer

---
"@mbe/reservations-service": patch
---

An ended hold is now cleaned up when Stripe no longer has its payment, instead of being tried again on every run.

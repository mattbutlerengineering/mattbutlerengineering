---
"@mbe/reservations-service": patch
---

When a booking is refused after its guest paid a deposit, the card hold is now released after the booking's locks are let go, so a slow payment provider no longer keeps other guests waiting. The table is free again at once. If the release fails, the guest still gets the refusal, and a later cleanup of ended holds tries again.

---
"@mbe/reservations-service": patch
---

A late cancellation settles even if staff already refunded some of it in the Stripe dashboard: what they sent counts toward what the guest is owed. Before, a retry could be refused by Stripe every time, or pay the guest twice (#15105).

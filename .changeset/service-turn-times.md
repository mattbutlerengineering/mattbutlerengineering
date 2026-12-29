---
"@mbe/reservations-service": patch
"@mbe/availability": patch
"@mbe/hospitality": patch
---

Online bookings last as long as the service's own turn times say, so a table is not offered again while the first party is still there (#14742). Turn times set only for large parties no longer give small parties a length below zero (#14743). `86` marks the live dish when a draft menu spells it without accents (#14744).

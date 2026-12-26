---
"@mbe/reservations-service": patch
"@mbe/hospitality": patch
"@mbe/api-client": patch
"@mbe/types": patch
"@mbe/service-bootstrap": patch
---

An agent's checkout link now carries a signed guest token, so the hosted page books the guest it was made for and asks only for required contact details their record lacks (#13902).

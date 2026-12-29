---
"@mbe/service-bootstrap": minor
"@mbe/reservations-service": patch
"@mbe/users-service": patch
"@mbe/agent-service": patch
---

The services no longer count all tablets at one venue as one visitor: signed-in people are rate limited per person (600 requests a minute), and visitors who are not signed in stay at 100 a minute per address.

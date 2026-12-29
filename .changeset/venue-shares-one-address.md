---
"@mbe/service-bootstrap": minor
"@mbe/reservations-service": patch
"@mbe/users-service": patch
"@mbe/agent-service": patch
---

A venue whose tablets share one internet address is no longer refused as "rate limited": signed-in people are counted per person (600 requests a minute), and visitors who are not signed in stay at 100 a minute per address.

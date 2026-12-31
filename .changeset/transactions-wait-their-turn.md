---
"@mbe/database": patch
"@mbe/reservations-service": patch
"@mbe/users-service": patch
"@mbe/agent-service": patch
---

A burst of requests waits its turn for a database connection for up to 5 seconds instead of failing after 2.

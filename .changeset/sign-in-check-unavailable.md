---
"@mbe/auth": patch
"@mbe/service-bootstrap": patch
"@mbe/reservations-service": patch
"@mbe/users-service": patch
"@mbe/agent-service": patch
---

When the sign-in provider's key list cannot be read for a moment, a signed-in request is now answered "try again" (503) instead of "invalid token", and no longer counts toward blocking the address it came from.

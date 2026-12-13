---
paths:
  - "scripts/**"
  - ".github/workflows/**"
---

# Known gotchas: metrics and staleness detection

> Moved verbatim from `gotchas.md` to load only when matching files are read. Same entry format.

- **A failure-streak detector cannot see a workflow that never ran** (#5815): recency is a separate axis, pinned by `scheduled-workflow-health.test.mjs`. GitHub drops scheduled runs under load and starts them 5–7 h late (`DEFAULT_OVERDUE_TOLERANCE_HOURS = 12`).
- **A unit-tested, scheduled collector can still have never produced a row** (#5527-#5531): a graceful skip looks like success. When a script depends on ambient capability (egress, a CLI binary, a credential), assert it exists where the script runs; output freshness is pinned by `metrics-freshness.test.mjs`.

## Moved from gotchas.md

- **A bot that writes to an issue/PR invalidates `updatedAt` as a measure of it.** The detector persists its own before-the-write timestamp; consumers read that, never `updatedAt`; unmeasured = age unknown, no fallback (#4274). Also fix the producer's own candidate gate, not just consumers (#5816).

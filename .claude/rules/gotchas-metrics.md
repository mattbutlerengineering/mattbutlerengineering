---
paths:
  - "scripts/**"
  - ".github/workflows/**"
---

# Known gotchas: metrics and staleness detection

> Moved verbatim from `gotchas.md` to load only when matching files are read. Same entry format.

- **A failure-streak detector cannot see a workflow that never ran** — recency is a separate axis: `classifyRunRecency()` (`fresh`/`overdue`/`never-ran`/`undeterminable`, fails closed) in `scheduled-workflow-health.mjs` (#5815). GitHub drops scheduled runs under load and starts them 5–7 h late; `DEFAULT_OVERDUE_TOLERANCE_HOURS = 12`.
- **A unit-tested, scheduled collector can still have never produced a row** — a graceful skip looks identical to success (#5527-#5531). When a script depends on ambient capability (egress, a CLI binary, a credential), assert it exists where the script runs and freshness-check its output: `scripts/metrics-freshness.mjs`, whose `freshnessExitCode()` fails an empty set.

## Moved from gotchas.md

- **A bot that writes to an issue/PR invalidates `updatedAt` as a measure of it.** The detector persists its own before-the-write timestamp; consumers read that, never `updatedAt`; unmeasured = age unknown, no fallback (#4274). Also fix the producer's own candidate gate, not just consumers (#5816).

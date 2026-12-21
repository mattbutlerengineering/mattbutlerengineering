---
paths:
  - "scripts/**"
  - ".github/workflows/**"
---

# Known gotchas: metrics and staleness detection

> Moved verbatim from `gotchas.md` to load only when matching files are read. Same entry format.

- **Failure-streak detectors miss workflows that never ran** (#5815): recency pinned by `scheduled-workflow-health.test.mjs` (no check: external cron drift, 5–7 h late).
- **Assert ambient deps exist where scheduled collectors run** (#5527–#5531): freshness pinned by `metrics-freshness.test.mjs`.

## Moved from gotchas.md

- **A bot that writes to an issue/PR invalidates `updatedAt` as a measure of it.** The detector persists its own before-the-write timestamp; consumers read that, never `updatedAt`; unmeasured = age unknown, no fallback (#4274). Also fix the producer's own candidate gate, not just consumers (#5816).

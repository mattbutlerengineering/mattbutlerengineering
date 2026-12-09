---
stage: review
run: feature:floor-plan-chat
date: 2026-12-08
---

# Review

Two independent subagents read the diff: `reviewer` and `e2e-selector-drift-reviewer`.

- First pass: flag, 6 of 10. Fixed before this PR: checkout holds did not block; two chat ops on one table
  gave a 400; raising seats left `maxCovers` behind.
- Re-review: pass, 8 of 10 (threshold 7). Its prompt gap (the model did not know `being_booked`) is fixed
  after that re-review and was not re-reviewed.
- Selector review: no drift. Its optional dialog assertion is in the spec.
- Left open in #11476: four low-severity edge cases.

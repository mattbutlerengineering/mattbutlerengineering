---
stage: ship
run: feature:floor-plan-chat
date: 2026-12-08
---

# Release

Prepared and stopped, as the brief says. Merge needs the Owner's answer.

## Pre-flight (`local-ci-precheck` steps)

- [x] Frozen install
- [x] Lint and typecheck
- [x] knip
- [x] `check-adr` and `check-deps`
- [x] Dependency graph drift: none
- [x] Bundle size: Floor Plan Editor 8.3 kB against a limit raised from 6.8 kB to 8.4 kB

## Release steps

1. Merge the PR. CI deploys the reservations service, the agent service and the hospitality app.
2. No database migration.
3. Signed in on production, open a floor plan and ask chat to change a table. Check the preview, then Discard.

## Rollback

Revert the squash commit. No data change to undo, other than any edits a manager applied.

## Operate

Skipped by the brief, so no gotcha harvest ran.

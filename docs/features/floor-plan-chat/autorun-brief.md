# Autorun brief: floor-plan-chat

run: feature:floor-plan-chat
stop-after: decompose
date: 2026-11-29

## What and why

Managers edit the floor plan through the existing hospitality AI chat (add, remove and edit tables and other floor plan items) and upload a floor plan image to get tables proposed. Seeded from GitHub issue #10620. Inputs for the idea-stage questions (problem, who, evidence, rung, demo, spike, success, unknowns) are in `idea.md`. Do not re-ask them.

## Scale

Feature run, slug `floor-plan-chat`. Rung: Showstopper.

## Decided (from #10620, settled 2026-11-29)

1. Confirm step: preview, then approve. A diff of tables added, removed and changed. Nothing saves until approval.
2. Removing or moving a table with upcoming reservations: block, and list the affected bookings. Reassigning bookings is out of scope.
3. Chat location: the existing hospitality chat, floor plan aware through page context (`chatPageContext.ts`) plus floor plan tools. No new chat panel.
4. Image upload: PNG, JPEG and WebP only, 10 MB maximum, image deleted after import. Only accepted tables are saved. PDF is out of scope.
5. Model and cost: a mid-tier vision model reads the image, with a per-import dollar cap set at PRD (suggested about $0.10). Chat edits use the cheap model, as in #9381. Log cost per import with `logGenCost`. The `trackGenSpend` daily ceiling stays in force.

## Scope

In: chat edits to tables and floor plan items with preview and approve; image import that proposes tables for review; cost logging and cap; reservation-conflict blocking.
Out: PDF import, walkthrough video or scan, layout optimisation, reassigning bookings, a new chat panel, changes to the legacy availability ordering (#10476).

## Success criteria

A manager uploads a floor plan image and approves a bookable plan in under 5 minutes, fixing at most 20 percent of the tables by hand. Kill test: 10 real images; fewer than 7 reaching that bar kills or re-scopes the image import.

## Constraints

Reuse the typed-patch pattern from chat-first onboarding (#9381), `gen-route-factory.ts` cost plumbing and `gen-provider.ts`. Match existing Rialto UI rules. Hospitality app (`apps/hospitality`), agent service (`services/agent`), reservations service for table writes.

## User-facing surface

Yes. The PRD records `ux: required`.

## Tracker

Seed from #10620. Breakdown items carry `(tracker: #10620)`.

## Release authorization

No. Prepare and stop.

## operate

skip

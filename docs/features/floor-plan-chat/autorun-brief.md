# Autorun brief: floor-plan-chat

run: feature:floor-plan-chat
stop-after: ship
date: 2026-11-29

## What and why

Managers edit the floor plan through the existing hospitality AI chat (add, remove and edit tables and other floor plan items) and upload a floor plan image to get tables proposed. Seeded from GitHub issue #10620. Inputs for the idea-stage questions (problem, who, evidence, rung, demo, spike, success, unknowns) are in `idea.md`. Do not re-ask them.

## Scale

Feature run, slug `floor-plan-chat`. Rung: Showstopper.

## Decided (from #10620, settled 2026-11-29)

1. Confirm step: preview, then approve. A diff of tables added, removed and changed. Nothing saves until approval.
2. Removing or moving a table with upcoming reservations, or cutting its seats below an upcoming party size: block, and list the affected bookings. While any row is blocked, the whole proposal is refused: Apply is disabled and nothing saves. Each blocked row says how to fix it (ADR-044). Reassigning bookings is out of scope.
3. Chat location: the existing hospitality chat, floor plan aware through page context (`chatPageContext.ts`) plus floor plan tools. No new chat panel.
4. Image upload: PNG, JPEG and WebP only, 10 MB maximum, image deleted after import. Only accepted tables are saved. PDF is out of scope.
5. Model and cost: the configured `claude-haiku-5-5` on the Anthropic provider reads the image, with a per-import cap of $0.10. The 10-image spike decides whether it is good enough; if it fails, stop and return to the Owner before any switch to a pricier model. Chat edits use the same cheap model, as in #9381. Log cost per import with `logGenCost`.
6. Budget: image import has its own $2 per day budget, separate from the shared `GEN_DAILY_CEILING_USD` ($0.50 per day default), which is unchanged.
7. Vendor terms: the Owner confirms Anthropic's retention and training terms for API inputs before image import is enabled. It ships behind a flag that stays off until the Owner records the answer in #10620.

## Scope

In: chat edits to tables (add, remove, edit) with preview and approve; image import that proposes tables for review; cost logging and cap; reservation-conflict blocking.
Out: walls and sections, PDF import, walkthrough video or scan, layout optimisation, reassigning bookings, a new chat panel, changes to the legacy availability ordering (#10476).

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

## Resume 2026-12-07 (Owner, this session)

These answers override anything above that conflicts with them.

- Scope: chat edits only (the ux.md correction and breakdown Milestones 1 to 3). Image import is out of this run.
- #10620 was deferred on 2026-12-06 (stay on the free Gemini tier, no new model spend). The Owner lifts the deferral for chat edits only.
- Model: use the chat model already in production. No new paid model and no new model spend. Decision 5 above names `claude-haiku-5-5`; treat that model assumption as out of date. Free-tier failures under load are an accepted risk.
- Release authorization: unchanged. No. Prepare and stop.

---
id: ADR-041
title: Venue Availability Config Folds into Weekly Schedule, Date Exception and Block
status: active
provisional: true
date: 2026-11-28
---

# ADR-041: Venue Availability Config Folds into Weekly Schedule, Date Exception and Block

> **Status: provisional** (`status: active` with `provisional: true`, because the ADR structural check accepts only `active`, `superseded` and `deprecated`). This records the target the Owner agreed on 2026-11-28. It is not built: the Owner chose to rebuild the pipeline over today's config first. When the work in #10478 is designed, this ADR should be confirmed and should supersede decision 1 of [ADR-030](ADR-030-availability-layered-rows-pure-engine.md), [ADR-031](ADR-031-regular-week-service-days-and-hour-sets.md) and [ADR-032](ADR-032-section-closure-is-a-tables-rule-that-remembers-its-section.md). Until then those three stay in force.

## Context

A Manager meets eight overlapping concepts when setting availability: schedules, schedule assignments, day-hours sets, special hours, alternate schedules for a date, closures (whole-day, window and section), table blocks and the Tonight controls (stop, close early). Several do the same job. Dated assignments compete by precedence, three mechanisms can change a day's hours and the last one wins silently, and overlapping closures only warn.

## Decision

A venue configures three things:

- **Weekly schedule.** Services per weekday, each with hours, last seating, seating times, channels, party range, turn times, pacing and a buffer between seatings (`bufferMinutes`, 0 to 120, default 0). The work in #10478 must carry `bufferMinutes` when it migrates the config.
- **Date exception.** One record for a date or range: closed, different hours, or another schedule. The most specific one wins, and a conflict is refused when it is saved.
- **Block.** Closes a time window for a venue, service, section, table or channel. Tonight changes are blocks with an expiry. A block only closes; it does not lower pacing.

Limits only tighten on the way down. A service can lower the venue's pacing or party range and can never raise it. The buffer follows the same rule: it only adds time between seatings, never shortens the turn time, and is set per service with no venue-wide value.

## Consequences

- The pipeline's gates map one to one: the weekly schedule and date exceptions feed gate 3, venue, service and channel blocks feed gate 6, and table and section blocks remove tables in gate 8.
- It requires a migration of live venue configuration and of the Manager pages that edit it. That is the largest and riskiest piece of the design and needs its own design run.
- Dated schedule swaps become date exceptions, so "no assignment means closed" stops being a way to close a venue by accident.

## Alternatives Considered

- **Keep the eight concepts and improve the pages.** The overlap is in the model, so the pages can only explain it.
- **Fold now, with the pipeline.** It would put a data migration and an engine rewrite in the same release. The Owner chose to separate them.

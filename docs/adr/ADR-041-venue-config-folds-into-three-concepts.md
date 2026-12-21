---
id: ADR-041
title: Venue Availability Config Folds into Weekly Schedule, Date Exception and Block
status: active
provisional: true
date: 2026-11-28
---

# ADR-041: Venue Availability Config Folds into Weekly Schedule, Date Exception and Block

> **Status: provisional** (`status: active` with `provisional: true`, because the ADR structural check accepts only `active`, `superseded` and `deprecated`). This records the target the Owner agreed on 2026-11-28, expanded by the #10478 architecture design on 2026-12-19 ([`docs/features/availability-config-fold/architecture.md`](../features/availability-config-fold/architecture.md)). It is not yet built: `#10476`, `#10479` and `#10480` land first. When Stage 7 of #10478 completes and the legacy tables are dropped, this ADR will be confirmed (removing `provisional: true`) and will supersede decision 1 of [ADR-030](ADR-030-availability-layered-rows-pure-engine.md), [ADR-031](ADR-031-regular-week-service-days-and-hour-sets.md) and [ADR-032](ADR-032-section-closure-is-a-tables-rule-that-remembers-its-section.md). Until then those three stay in force.

## Context

A Manager meets eight overlapping concepts when setting availability: schedules, schedule assignments, day-hours sets, special hours, alternate schedules for a date, closures (whole-day, window and section), table blocks and the Tonight controls (stop, close early). Several do the same job. Dated assignments compete by precedence, three mechanisms can change a day's hours and the last one wins silently, and overlapping closures only warn.

## Decision

A venue configures three things (backed by stable `VenueService` identities):

- **Weekly schedule** (`WeeklySchedule` + `WeeklyScheduleService`). Named 7-day templates with explicit per-weekday service rows (`weekday`, hours, last seating, seating times, channels, pacing and `#10482` `bufferMinutes`, 0 to 120, default 0). Exactly one non-archived default weekly schedule per venue; alternate schedules carry no assignments or precedence and apply only via a date exception.
- **Date exception** (`DateException`). One record for a date or range: `closed`, `different_hours`, or `use_schedule`. Live exceptions form a **laminar interval family**: the strictly narrowest covering interval wins, and identical or partially overlapping intervals are refused on save (`exception_conflict`).
- **Block** (`AvailabilityBlock` + `AvailabilityBlockTable`). Closes a time window (or whole service day) for a `venue`, `service`, `channel`, `section` (elevated to a first-class target, preserving live membership expansion and delete-time materialisation), or `table`. Tonight closures (`pause_online`, `close_early`, `stop_window`, `block_tables`) are blocks with an expiry (`expiresAt`). Same-target blocks overlapping on any covered date and time window are refused on save (`block_conflict`); cross-target blocks compose additively. A block only closes; it does not lower pacing.

Limits only tighten on the way down. A service can lower the venue's pacing or party range and can never raise it. The buffer follows the same rule: it only adds time between seatings, never shortens the turn time, and is set per service with no venue-wide value.

### Design Decisions Recorded in #10478 (2026-12-19)

1. **Tonight lower pacing:** A one-date `different_hours` `DateException` (`startsOn = endsOn`) may carry an optional lower venue pacing cap (`pacingCap`, `Int?`). When `services` is `null`, the exception inherits the day's baseline schedule services so Tonight pacing (and `#10481` `bookingOpensAt`) never duplicates or freezes schedule hours.
2. **Per-service turn times and party range:** Deferred out of the #10478 fold. The fold migrates existing behaviour only (carrying per-service `pacing` and `#10482` `bufferMinutes`, while keeping `durationRules`, `defaultReservationDuration` and `maxPartySize` venue-wide on `Venue.settings`). Per-service turn times and party range are tracked separately as additive `WeeklyScheduleService.rules` fields.
3. **Existing `AvailabilityChange` history:** Pre-fold audit rows (`inverse.version === 1`) are kept as read-only history (`revertible: false`; revert attempts answer `409 Conflict` with `code: "not-revertable"`). Post-fold saves write `inverse.version === 2` and remain revertible.

## Consequences

- The pipeline's gates (ADR-037) map one to one: weekly schedules and date exceptions feed gate 3 (`bookingOpensAt` feeds gate 2; `pacingCap` feeds gate 8), whole-day channel blocks feed gate 1, venue, service and windowed channel blocks feed gate 6, and table and section blocks remove tables in gate 8.
- Dated schedule swaps become date exceptions, so "no assignment means closed" stops being a way to close a venue by accident.
- `ClosureOutcome` transitions from `dateRuleId` to dual nullable FKs (`dateExceptionId`, `availabilityBlockId`) with an XOR `CHECK` constraint and partial unique indexes, preserving `DateRule.id` across migration so active notices, call lists, refund jobs and rebooking links stay unbroken.
- `VenueHolidayDecision` (`open_as_usual`) remains unchanged outside the engine.
- Migration runs expand → shadow → cutover → contract, gated by a first-written 368-day per-venue per-date `ResolvedDay` equality test (`packages/availability/src/__tests__/config-fold-equality.test.ts`). Full specification: [`docs/features/availability-config-fold/architecture.md`](../features/availability-config-fold/architecture.md).

## Drafted Supersession Notes (Apply on Stage 7 Cutover)

When the final Stage 7 cleanup PR drops the legacy V1 tables:

- **ADR-030 (Decision 1 amended):** `Schedule`, `ScheduleService`, `ScheduleAssignment`, `DateRule` and `DateRuleTable` are replaced by ADR-041's `WeeklySchedule`, `WeeklyScheduleService`, `DateException`, `AvailabilityBlock` and `AvailabilityBlockTable` (`VenueService` stays). Decisions 2 (FKs + versioned JSONB), 3 (pure `@mbe/availability` engine, as amended by ADR-037) and 4 (`Venue.availabilityVersion` CAS + `AvailabilityChange`) remain active. `docs/adr/README.md`: `amended (by ADR-037, ADR-041)`.
- **ADR-031 (superseded by ADR-041):** `ScheduleService.{weekdays, dayHours}` hour sets are replaced by explicit per-weekday `WeeklyScheduleService` rows (`@@unique([weeklyScheduleId, venueServiceId, weekday])`). `docs/adr/README.md`: `superseded (by ADR-041)`.
- **ADR-032 (superseded by ADR-041):** `DateRule(targetKind: "tables", sectionId)` is replaced by first-class `AvailabilityBlock(targetKind: "section", sectionId)`, keeping live membership expansion (`expandSectionBlocks`) and delete-time materialisation to `table` (`materialiseSectionBlocks`). `docs/adr/README.md`: `superseded (by ADR-041)`.

## Alternatives Considered

- **Keep the eight concepts and improve the pages.** The overlap is in the model, so the pages can only explain it.
- **Fold now, with the pipeline.** It would put a data migration and an engine rewrite in the same release. The Owner chose to separate them.
- **Keep ADR-031 `weekdays` + `dayHours` on `WeeklyScheduleService`.** Rejected in #10478 design: explicit per-weekday rows eliminate `encodeWeek`/`decodeWeek`/`weekday_clash` complexity and prevent duplicate weekday definitions at the database unique-index level.

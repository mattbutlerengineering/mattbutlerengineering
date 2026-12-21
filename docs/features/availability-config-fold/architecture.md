---
stage: architect
run: feature:availability-config-fold
date: 2026-12-19
issue: "#10478"
assumptions:
  - Facts about `main` are verified against commit `b938ce082` (2026-12-19).
  - Issue `#10482` (per-service seating buffer `bufferMinutes`) is already closed and shipped on `main`; this fold migrates `bufferMinutes` directly alongside `pacing`.
  - Owner defaults applied for this design run: (1) Tonight "lower pacing" lives on a one-date `different_hours` `DateException` (`pacingCap`); (2) per-service turn times and party range are NOT added during the fold and are tracked as a separate follow-up issue; (3) pre-fold `AvailabilityChange` rows (`inverse.version === 1`) remain as read-only history and are not revertible after cutover.
  - Prerequisite ordering per Owner comment 2026-12-18: `#10476`, `#10479`, and `#10480` land before Stage 1 implementation begins.
  - Gate order and reason codes (ADR-037, ADR-038, ADR-039) do not change.
---

# Architecture: Venue Availability Config Fold (ADR-041)

## 1. Executive Summary & Design Decisions

Today a Manager configures availability through eight overlapping mechanisms stored across six tables (`Schedule`, `VenueService`, `ScheduleService` with ADR-031 `weekdays`/`dayHours`, `ScheduleAssignment` with `precedence`, `DateRule` with five kinds and four targets, and `DateRuleTable`). Dated assignments compete by numeric `precedence`, three mechanisms can change a day's hours with silent last-wins (`createdAt`), and overlapping closures only warn.

This design folds venue availability configuration into **three concepts** (ADR-041), grounded in stable `VenueService` identities:

1. **Weekly schedule** (`WeeklySchedule` + `WeeklyScheduleService`) — named 7-day templates of services per weekday. Exactly one non-archived default weekly schedule per venue; alternate schedules have no assignments and no precedence and take effect only when referenced by a `DateException`.
2. **Date exception** (`DateException`) — one record for a date or range: `closed`, `different_hours`, or `use_schedule`. Governed by a formal **laminar-interval rule**: strictly narrower intervals win; identical or partially overlapping intervals are refused on save.
3. **Block** (`AvailabilityBlock` + `AvailabilityBlockTable`) — closes a time window (or whole service day) for a `venue`, `service`, `channel`, `section`, or `table`, with optional weekday recurrence, inline `excludedDates` (replacing `skip` + `seriesId`), open-ended `"until I reopen"`, or Tonight `expiresAt`. Same-target overlapping blocks are refused on save; cross-target blocks compose additively.

### Applied Owner Defaults (2026-12-19)

| Question                              | Decision                                       | Effect                                                                                                                                                                                                                                                  |
| ------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tonight "lower pacing" home           | **One-date `different_hours` `DateException`** | `DateException.pacingCap` (`Int?`, valid only when `kind = different_hours` and `startsOn = endsOn`). When `services` is `null`, the exception inherits the day's schedule services and applies only `pacingCap` (and/or `#10481` `bookingOpensAt`).    |
| Per-service turn times & party range  | **No — defer to separate follow-up**           | Keep `durationRules`, `defaultReservationDuration`, and `maxPartySize` venue-wide on `Venue.settings`. Carry existing `rules.pacing` and `#10482` `rules.bufferMinutes` only. Filed separately as `#12842`.                                             |
| Existing `AvailabilityChange` history | **Read-only history**                          | Pre-fold audit rows (`inverse.version === 1`) stay readable in `/availability/history` with `revertible: false`; revert requests return `409 Conflict` (`code: "not-revertable"`). Post-fold saves write `inverse.version === 2` and remain revertible. |

### Pipeline Alignment (ADR-037)

```mermaid
flowchart LR
  WS["WeeklySchedule + WeeklyScheduleService"] --> G3["Gate 3: resolve_day"]
  DE["DateException (closed | different_hours | use_schedule)"] --> G3
  DE -. "bookingOpensAt (#10481)" .-> G2["Gate 2: booking_window"]
  DE -. "pacingCap (Tonight)" .-> G8["Gate 8: capacity (pacing)"]
  AB1["AvailabilityBlock (channel, whole-day)"] --> G1["Gate 1: venue_gate (booking_off)"]
  AB2["AvailabilityBlock (venue | service | channel windowed)"] --> G6["Gate 6: blocks (blocked)"]
  AB3["AvailabilityBlock (section | table)"] --> G8T["Gate 8: capacity (no_table)"]
```

---

## 2. Target Prisma Schema

All five new tables are venue-scoped (`venue_id NOT NULL`), enforce `ENABLE` + `FORCE ROW LEVEL SECURITY` with `venue_isolation` policy and `app_reservations` grants (ADR-026), register in `RLS_MODELS` (`services/reservations/src/services/venue-scoped-prisma.ts`), index every FK scalar and `venue_id` (ADR-069), and pair every Prisma `enum` with a same-named Zod schema in `@mbe/types` (`scripts/prisma-enum-drift.mjs`).

### 2.1 New Enums & Models (`services/reservations/prisma/schema.prisma`)

```prisma
enum DateExceptionKind {
  closed
  different_hours
  use_schedule
}

enum DateExceptionSource {
  manual
  holiday
  tonight
}

enum AvailabilityBlockTarget {
  venue
  service
  channel
  section
  table
}

enum AvailabilityBlockSource {
  manual
  holiday
  tonight
  pause
}

/// Concept 1: A named 7-day template of services (ADR-041).
/// Exactly one non-archived `isDefault` schedule per venue via partial unique index.
/// Alternate schedules (`isDefault = false`) never apply by weekday assignment; they take
/// effect only when referenced by a `DateException(kind: use_schedule)`.
model WeeklySchedule {
  id             String                  @id @default(cuid())
  venueId        String                  @map("venue_id")
  venue          Venue                   @relation(fields: [venueId], references: [id], onDelete: Cascade)
  name           String
  isDefault      Boolean                 @default(false) @map("is_default")
  archivedAt     DateTime?               @map("archived_at")
  services       WeeklyScheduleService[]
  dateExceptions DateException[]
  createdAt      DateTime                @default(now()) @map("created_at")
  updatedAt      DateTime                @updatedAt @map("updated_at")

  @@index([venueId])
  @@unique([venueId], where: raw("\"is_default\" AND \"archived_at\" IS NULL"), map: "weekly_schedules_one_default_per_venue_key")
  @@map("weekly_schedules")
}

/// One service's hours and rules on one weekday (0 = Sunday … 6 = Saturday) inside a WeeklySchedule.
/// Replaces ADR-031's base-hours + `weekdays` + `dayHours` sets with explicit per-weekday rows.
model WeeklyScheduleService {
  id               String         @id @default(cuid())
  venueId          String         @map("venue_id")
  venue            Venue          @relation(fields: [venueId], references: [id], onDelete: Cascade)
  weeklyScheduleId String         @map("weekly_schedule_id")
  weeklySchedule   WeeklySchedule @relation(fields: [weeklyScheduleId], references: [id], onDelete: Cascade)
  venueServiceId   String         @map("venue_service_id")
  venueService     VenueService   @relation(fields: [venueServiceId], references: [id])
  /// 0 = Sunday … 6 = Saturday.
  weekday          Int
  opensAt          Int            @map("opens_at")
  lastSeatingAt    Int            @map("last_seating_at")
  closesAt         Int            @map("closes_at")
  /// { version: 1, interval } | { version: 1, fixed: [minutes] }
  seating          Json
  /// Subset of { online, phone }; empty = walk-in only.
  bookingTypes     String[]       @default([]) @map("booking_types")
  /// Versioned value bundle: { version: 1, pacing?: { covers, windowMinutes }, bufferMinutes?: 0..120 }.
  /// Future additive home for #10484 (`membersOnly`) and follow-up per-service partyRange/durationRules.
  rules            Json           @default("{}")

  @@unique([weeklyScheduleId, venueServiceId, weekday])
  @@index([venueId])
  @@index([weeklyScheduleId])
  @@index([venueServiceId])
  @@map("weekly_schedule_services")
}

/// Concept 2: One record for a date or date range overriding the default weekly schedule (ADR-041).
/// Live rows (`deletedAt IS NULL`) form a laminar interval family: narrowest interval wins;
/// identical or partially overlapping intervals are refused on save.
model DateException {
  id              String              @id @default(cuid())
  venueId         String              @map("venue_id")
  venue           Venue               @relation(fields: [venueId], references: [id], onDelete: Cascade)
  kind            DateExceptionKind
  startsOn        DateTime            @map("starts_on") @db.Date
  /// Non-null for `closed` and `different_hours` (single date: `endsOn = startsOn`).
  /// Null permitted ONLY on `use_schedule` (future regular-hours switch; at most one open-ended per venue).
  endsOn          DateTime?           @map("ends_on") @db.Date
  /// Non-null iff `kind = use_schedule`.
  scheduleId      String?             @map("schedule_id")
  schedule        WeeklySchedule?     @relation(fields: [scheduleId], references: [id], onDelete: Restrict)
  /// Versioned bundle `{ version: 1, services: [{ venueServiceId, opensAt, lastSeatingAt, closesAt, seating, bookingTypes, rules? }] }`.
  /// Valid ONLY on `kind = different_hours`. Null on `different_hours` means "inherit baseline schedule hours"
  /// (permitted only when `pacingCap` or `bookingOpensAt` is set).
  services        Json?
  /// Tonight lower-pacing cap (covers per venue pacing window). Valid ONLY when `kind = different_hours`
  /// and `startsOn = endsOn` (single date). Can only lower venue pacing, never raise.
  pacingCap       Int?                @map("pacing_cap")
  /// #10481 release schedule (UTC instant). Valid on `different_hours` or `use_schedule`.
  bookingOpensAt  DateTime?           @map("booking_opens_at") @db.Timestamptz(3)
  source          DateExceptionSource @default(manual)
  holidayKey      String?             @map("holiday_key")
  guestMessage    String?             @map("guest_message") @db.VarChar(200)
  staffNote       String?             @map("staff_note")
  /// Set ONLY when `source = tonight` (service-day boundary, informational/UI).
  expiresAt       DateTime?           @map("expires_at") @db.Timestamptz(3)
  createdBy       String              @map("created_by")
  createdAt       DateTime            @default(now()) @map("created_at")
  deletedAt       DateTime?           @map("deleted_at")
  closureOutcomes ClosureOutcome[]

  @@index([venueId, startsOn])
  @@index([scheduleId])
  @@map("date_exceptions")
}

/// Concept 3: Closes a time window (or whole service day) for a venue, service, channel, section or table.
/// Tonight closures are blocks with `source = tonight` and `expiresAt` set (engine enforces `startsOn = serviceDate`).
/// Same-target blocks overlapping on any covered date and time window are refused on save.
model AvailabilityBlock {
  id              String                   @id @default(cuid())
  venueId         String                   @map("venue_id")
  venue           Venue                    @relation(fields: [venueId], references: [id], onDelete: Cascade)
  targetKind      AvailabilityBlockTarget  @map("target_kind")
  /// Non-null iff `targetKind = service`.
  venueServiceId  String?                  @map("venue_service_id")
  venueService    VenueService?            @relation(fields: [venueServiceId], references: [id], onDelete: Restrict)
  /// Subset of { online, phone, waitlist }; non-empty iff `targetKind = channel`.
  channels        String[]                 @default([])
  /// Non-null iff `targetKind = section` (live membership expanded before Gate 8; materialised to `table` on section delete).
  sectionId       String?                  @map("section_id")
  section         FloorPlanSection?        @relation(fields: [sectionId], references: [id], onDelete: SetNull)
  /// Join rows present iff `targetKind = table`.
  tables          AvailabilityBlockTable[]
  startsOn        DateTime                 @map("starts_on") @db.Date
  /// Null = "until I reopen".
  endsOn          DateTime?                @map("ends_on") @db.Date
  /// Empty = every day in `[startsOn, endsOn]`; non-empty = only these weekdays (0 = Sunday … 6 = Saturday).
  repeatWeekdays  Int[]                    @default([]) @map("repeat_weekdays")
  /// Specific service dates skipped out of a repeating/range block (replaces `DateRule.kind = skip` + `seriesId`).
  excludedDates   DateTime[]               @default([]) @map("excluded_dates") @db.Date
  /// `{ version: 1, from, to }` minutes past local midnight; null = whole service day (0..2880).
  window          Json?
  source          AvailabilityBlockSource  @default(manual)
  guestMessage    String?                  @map("guest_message") @db.VarChar(200)
  staffNote       String?                  @map("staff_note")
  /// Tonight blocks only: service-day boundary, set at write time.
  expiresAt       DateTime?                @map("expires_at") @db.Timestamptz(3)
  createdBy       String                   @map("created_by")
  createdAt       DateTime                 @default(now()) @map("created_at")
  deletedAt       DateTime?                @map("deleted_at")
  closureOutcomes ClosureOutcome[]

  @@index([venueId, startsOn])
  @@index([venueServiceId])
  @@index([sectionId])
  @@map("availability_blocks")
}

/// FK join rows for `AvailabilityBlock.targetKind = table`.
model AvailabilityBlockTable {
  blockId String            @map("block_id")
  block   AvailabilityBlock @relation(fields: [blockId], references: [id], onDelete: Cascade)
  tableId String            @map("table_id")
  table   Table             @relation(fields: [tableId], references: [id], onDelete: Cascade)
  venueId String            @map("venue_id")
  venue   Venue             @relation(fields: [venueId], references: [id], onDelete: Cascade)

  @@id([blockId, tableId])
  @@index([tableId])
  @@index([venueId])
  @@map("availability_block_tables")
}
```

### 2.2 Kept & Updated Existing Models

- **`VenueService` (`venue_services`)**: **Unchanged** (`id`, `venueId`, `name`, `position`, `archivedAt`). Gains relations to `WeeklyScheduleService[]` and `AvailabilityBlock[]`.
- **`VenueHolidayDecision` (`venue_holiday_decisions`)**: **Unchanged** (workflow record for `"open_as_usual"`; engine never reads it).
- **`AvailabilityChange` (`availability_changes`)**: **Schema unchanged**. New saves write `inverse.version = 2`; pre-fold `inverse.version = 1` rows stay read-only.
- **`ClosureOutcome` (`closure_outcomes`)**:
  - **Stage 1 (expand)**: Add nullable `dateExceptionId String? @map("date_exception_id")` (`@@index([dateExceptionId])`) and nullable `availabilityBlockId String? @map("availability_block_id")` (`@@index([availabilityBlockId])`), both with FKs to `date_exceptions` and `availability_blocks`.
  - **Stage 7 (contract)**: Drop `dateRuleId` and old `@@unique([dateRuleId, reservationId])`; add `CHECK ((date_exception_id IS NOT NULL)::int + (availability_block_id IS NOT NULL)::int = 1)` via `NOT VALID` then `VALIDATE CONSTRAINT` (ADR-069); add partial unique indexes:
    - `@@unique([dateExceptionId, reservationId], where: raw("\"date_exception_id\" IS NOT NULL"), map: "closure_outcomes_date_exception_reservation_key")`
    - `@@unique([availabilityBlockId, reservationId], where: raw("\"availability_block_id\" IS NOT NULL"), map: "closure_outcomes_block_reservation_key")`

### 2.3 Complete Field-by-Field Mapping Table (Zero TBDs)

#### Table & Row Concepts

| Current Model / Field                                                                                        | Current Semantics                                              | Target Model / Field                                                                                                                       | Exact Migration / Transformation Rule                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VenueService.*` (`id`, `venueId`, `name`, `position`, `archivedAt`)                                         | Stable service identity                                        | `VenueService.*`                                                                                                                           | **Kept in place** (same table, same IDs).                                                                                                                                                                                                                                                                                                                         |
| `Schedule.id`, `venueId`, `name`, `archivedAt`, `createdAt`, `updatedAt`                                     | Schedule template identity                                     | `WeeklySchedule.*`                                                                                                                         | Preserves `id` for live default schedule and any live alternate schedule referenced by a dated assignment or `use_schedule` rule. Archived schedules only referenced by soft-deleted rules are omitted unless referenced by a live `DateException`.                                                                                                               |
| `Schedule.isRegular`                                                                                         | Marks the one active regular schedule                          | `WeeklySchedule.isDefault`                                                                                                                 | `true` for the single active default schedule; `false` for named alternate schedules.                                                                                                                                                                                                                                                                             |
| `Schedule.kind` (`regular` \| `alternate` \| `holiday`)                                                      | Distinguishes regular vs alternate vs holiday                  | **Eliminated** (folded into `WeeklySchedule.isDefault`)                                                                                    | `isRegular = true` → `isDefault = true`. Future-dated `kind = regular` handover schedules become `WeeklySchedule(isDefault = false)` referenced by an open-ended `DateException(kind = use_schedule, endsOn = null)`.                                                                                                                                             |
| `ScheduleService.id`, `venueId`, `scheduleId`, `venueServiceId`                                              | One row per `(schedule, service)`                              | `WeeklyScheduleService.*`                                                                                                                  | Expanded to one row per active `(weeklyScheduleId, venueServiceId, weekday)` (`0..6`) via `hoursOn(row, weekday)`. New CUID per weekday row (reusing `ScheduleService.id` on the first active weekday is optional; engine compares semantically).                                                                                                                 |
| `ScheduleService.opensAt`, `lastSeatingAt`, `closesAt`, `seating`, `bookingTypes`                            | Base service hours                                             | `WeeklyScheduleService.{opensAt, lastSeatingAt, closesAt, seating, bookingTypes}`                                                          | Resolved per weekday via `hoursOn(row, weekday)`.                                                                                                                                                                                                                                                                                                                 |
| `ScheduleService.weekdays`, `ScheduleService.dayHours` (ADR-031)                                             | Base weekday scope + per-weekday hour overrides                | **Eliminated** (encoded directly as `WeeklyScheduleService.weekday` rows)                                                                  | For each `d` in `0..6` covered by the schedule's assignment, `hoursOn(row, d)` emits 0 or 1 `WeeklyScheduleService` row with `weekday = d`.                                                                                                                                                                                                                       |
| `ScheduleService.rules` (`{ version: 1, pacing?, bufferMinutes? }`)                                          | Per-service pacing cap + `#10482` seating buffer               | `WeeklyScheduleService.rules`                                                                                                              | Copied verbatim onto every emitted weekday row for that `(scheduleId, venueServiceId)`.                                                                                                                                                                                                                                                                           |
| `ScheduleAssignment` (`weekdays`, `startsOn`, `endsOn`, `precedence`)                                        | Maps weekdays & date ranges to schedules by numeric precedence | **Eliminated**                                                                                                                             | Undated assignments fold into `WeeklySchedule(isDefault = true)` per weekday by highest `precedence`. Dated assignments convert into coalesced, non-overlapping `DateException(kind: use_schedule)` ranges (weekday-filtered dated assignments synthesize a named `WeeklySchedule` blending the alternate's filtered weekdays with the default's other weekdays). |
| `DateRule` (`kind = special_hours`)                                                                          | Custom services for date/range                                 | `DateException(kind = different_hours)`                                                                                                    | Preserves `id`. `payload.services` → `services: { version: 1, services }`. Any `repeat` or `skip` children are expanded/split into laminar `DateException` ranges (§5.2).                                                                                                                                                                                         |
| `DateRule` (`kind = use_schedule`, `useScheduleId`)                                                          | Use named schedule on date/range                               | `DateException(kind = use_schedule, scheduleId)`                                                                                           | Preserves `id`. `useScheduleId` → `scheduleId`. Any `repeat`/`skip` expanded/split into laminar ranges.                                                                                                                                                                                                                                                           |
| `DateRule` (`kind = closure`, `targetKind = venue`, `window = null`, `repeat = null`, `endsOn != null`)      | Whole-day bounded venue closure                                | `DateException(kind = closed)`                                                                                                             | Preserves `id`. `startsOn`, `endsOn`, `source`, `holidayKey`, `guestMessage`, `staffNote`, `createdBy`, `createdAt`, `deletedAt` copied directly.                                                                                                                                                                                                                 |
| `DateRule` (`kind = closure`, `targetKind = venue`, `window != null` OR `repeat != null` OR `endsOn = null`) | Windowed, repeating, or open-ended venue closure               | `AvailabilityBlock(targetKind = venue)`                                                                                                    | Preserves `id`. `window`, `endsOn` (nullable), `repeat.weekdays` → `repeatWeekdays`, child `skip` dates → `excludedDates`.                                                                                                                                                                                                                                        |
| `DateRule` (`kind = closure`, `targetKind = service`, `venueServiceId`)                                      | Service closure (all-day or windowed)                          | `AvailabilityBlock(targetKind = service, venueServiceId)`                                                                                  | Preserves `id`. `window`, `endsOn`, `repeatWeekdays`, `excludedDates` preserved.                                                                                                                                                                                                                                                                                  |
| `DateRule` (`kind = closure`, `targetKind = booking`, `bookingTypes`)                                        | Channel closure / Pause online                                 | `AvailabilityBlock(targetKind = channel, channels)`                                                                                        | Preserves `id`. Empty legacy `bookingTypes: []` normalized to `["online", "phone", "waitlist"]`. `source = pause` preserved (replaces wire `origin: "pause"`).                                                                                                                                                                                                    |
| `DateRule` (`kind = closure`, `targetKind = tables`, `sectionId != null`) (ADR-032)                          | Section closure                                                | `AvailabilityBlock(targetKind = section, sectionId)`                                                                                       | Preserves `id`. Elevated to first-class `targetKind = section`; zero join rows written.                                                                                                                                                                                                                                                                           |
| `DateRule` (`kind = closure`, `targetKind = tables`, `sectionId = null`) + `DateRuleTable`                   | Explicit table block                                           | `AvailabilityBlock(targetKind = table)` + `AvailabilityBlockTable`                                                                         | Preserves `id`. Each `DateRuleTable(dateRuleId, tableId, venueId)` → `AvailabilityBlockTable(blockId, tableId, venueId)`.                                                                                                                                                                                                                                         |
| `DateRule` (`kind = skip`, `seriesId`)                                                                       | Excludes one date from a series or scope-conflict              | **Eliminated**                                                                                                                             | On a repeating closure (`AvailabilityBlock`): date appended to parent `block.excludedDates`. On `special_hours`/`use_schedule` (`DateException`): parent range split around the skipped date during migration.                                                                                                                                                    |
| `DateRule.seriesId` (non-skip one-date edit of a series)                                                     | Replaces one occurrence of a repeating rule                    | **Eliminated**                                                                                                                             | Date appended to parent `AvailabilityBlock.excludedDates` AND the edit row migrates as a standalone single-date `AvailabilityBlock` (or `DateException` if hours/closed) preserving its `id`.                                                                                                                                                                     |
| `DateRule` (`kind = tonight`, `payload = { stop }`)                                                          | Tonight `pause_online`, `stop_window`, `block_tables`          | `AvailabilityBlock(source = tonight, expiresAt)`                                                                                           | Preserves `id`. Target mapped (`booking` → `channel`, `venue` → `venue`, `tables` → `table`). `payload.stop` → `window` (with `[0, 2880]` stored as `window: null` for whole-day `pause_online` / whole-day `block_tables`).                                                                                                                                      |
| `DateRule` (`kind = tonight`, `payload = { closeAt }`)                                                       | Tonight `close_early` (venue or service)                       | `AvailabilityBlock(targetKind = venue \| service, window = { version: 1, from: closeAt, to: 2880 }, source = tonight, expiresAt)`          | Preserves `id`. Closes all seatings at/after `closeAt` and preserves `runsIntoClosure` via `runsIntoBand`.                                                                                                                                                                                                                                                        |
| `DateRule` (`kind = tonight`, `payload = { pacing: { covers } }`)                                            | Tonight lower pacing                                           | `DateException(kind = different_hours, startsOn = endsOn = serviceDate, services = null, pacingCap = covers, source = tonight, expiresAt)` | Preserves `id` (or merges `pacingCap` onto an existing single-date `different_hours` exception on `today` if one already exists).                                                                                                                                                                                                                                 |
| `DateRule.repeat` (`{ version: 1, weekdays }`)                                                               | Weekday filter within date range                               | `AvailabilityBlock.repeatWeekdays` (`Int[]`)                                                                                               | Extracted directly to `Int[]` on blocks; materialized/split on `DateException`s (exceptions do not repeat).                                                                                                                                                                                                                                                       |
| `DateRule.guestMessage` (`VarChar(200)`)                                                                     | Guest-facing closure/hours message                             | `DateException.guestMessage` / `AvailabilityBlock.guestMessage`                                                                            | Copied verbatim to whichever target table the rule maps to.                                                                                                                                                                                                                                                                                                       |
| `DateRule.staffNote`                                                                                         | Internal note                                                  | `DateException.staffNote` / `AvailabilityBlock.staffNote`                                                                                  | Copied verbatim.                                                                                                                                                                                                                                                                                                                                                  |
| `DateRule.holidayKey`                                                                                        | Canonical holiday key                                          | `DateException.holidayKey`                                                                                                                 | Copied verbatim (null on blocks; holiday closures are `DateException(kind = closed)`).                                                                                                                                                                                                                                                                            |
| `DateRule.source` (`manual` \| `holiday` \| `tonight` \| `pause`)                                            | Provenance                                                     | `DateException.source` (`manual` \| `holiday` \| `tonight`) / `AvailabilityBlock.source` (`manual` \| `holiday` \| `tonight` \| `pause`)   | Copied verbatim; `pause` exists exclusively on `AvailabilityBlock`.                                                                                                                                                                                                                                                                                               |
| `DateRule.bookingOpensAt` (`TIMESTAMP(3)`)                                                                   | Unread `#10481` column                                         | `DateException.bookingOpensAt` (`Timestamptz(3)`)                                                                                          | Copied verbatim (interpreted as UTC instant) onto `DateException`.                                                                                                                                                                                                                                                                                                |
| `DateRule.expiresAt` (`Timestamptz(3)`)                                                                      | Tonight service-day boundary                                   | `DateException.expiresAt` / `AvailabilityBlock.expiresAt`                                                                                  | Copied verbatim for `source = tonight`; null for all other sources.                                                                                                                                                                                                                                                                                               |
| `DateRule.createdBy`, `createdAt`, `deletedAt`                                                               | Authorship & soft-delete                                       | Same columns on `DateException` / `AvailabilityBlock`                                                                                      | Copied verbatim. Soft-deleted `DateRule`s referenced by any `ClosureOutcome` MUST be migrated (with `deletedAt` preserved) so FKs, call lists, refund retries, and `manage-rebook` guest messages stay intact.                                                                                                                                                    |

### 2.4 Placement of Deferred Features (`#10481`–`#10485` & Follow-Up)

| Issue                                                            | Status on `main`            | Home in Folded Model                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `#10481` Release schedule (`not_released`)                       | Open                        | `DateException.bookingOpensAt` (`Timestamptz(3)`). Valid on `different_hours` (including `services: null` for a release-only date with normal hours) and `use_schedule`. Feeds Gate 2 (`booking_window`).                                                                                                 |
| `#10482` Per-service buffer (`bufferMinutes`)                    | **Closed (shipped)**        | **Migrated directly during `#10478`**: `WeeklyScheduleService.rules.bufferMinutes` (`0..120`, default `0`) and `DateException.services[i].rules.bufferMinutes` (fixes today's gap where special hours dropped buffers). Feeds Gate 8 (`capacity`).                                                        |
| `#10483` Table combinations                                      | Open                        | Floor-plan inventory layer (`TableCombination` / `TableCombinationMember` beside `Table`, NOT in the 3 config concepts). Gate 8 excludes any combination if any member table is blocked by an `AvailabilityBlock(targetKind = table \| section)`.                                                         |
| `#10484` Audience (`members_only`) & all-guest cap (`guest_cap`) | Open                        | `members_only`: `WeeklyScheduleService.rules.membersOnly: boolean` (and `DateException.services[i].rules.membersOnly`), carried onto `ResolvedService.membersOnly` → Gate 7. `guest_cap`: venue-wide `Venue.settings.guestBookingCap` → Gate 7.                                                           |
| `#10485` Section preference in table fit                         | Open                        | Floor-plan & booking request layer (`FloorPlanSection.guestSelectable`, `BookingRequest.sectionId`, `ReservationHold.sectionId`, `Reservation.preferredSectionId`). Gate 8 filters free unblocked tables to that section; a closed section (`AvailabilityBlock(targetKind = section)`) yields `no_table`. |
| Per-service turn times & party range (`#12842`)                  | Deferred (Owner default #2) | Remains venue-wide on `Venue.settings` (`durationRules`, `maxPartySize`) during `#10478`. Future additive fields in `WeeklyScheduleService.rules` (`partyRange?: { min?, max? }`, `durationRules?: DurationRule[]`) that may only tighten venue-wide limits — zero schema migration needed later.         |

---

## 3. Formal Specification: "Most Specific Wins, Conflict Refused on Save"

### 3.1 `DateException` — Laminar Interval Invariant (Gate 3)

Represent every live (`deletedAt IS NULL`) `DateException` $e$ as a closed interval of civil dates $I(e) = [e.\text{startsOn},\; e.\text{endsOn} ?? +\infty]$.

**Invariant E1 (Laminar family — enforced on every save in `validateConfigV2`):**
For every pair of distinct live `DateException`s $a \neq b$ in the same venue:

1. **Disjoint** ($I(a) \cap I(b) = \emptyset$), **OR**
2. **Strictly nested** ($I(a) \subsetneq I(b)$ or $I(b) \subsetneq I(a)$).

Equivalently, a save is **REFUSED** (`422 invalid-config`, `code: "exception_conflict"`, returning both exception IDs and the first overlapping date) if:

- **Identical span:** $I(a) = I(b)$ (e.g., two single-date exceptions on `2027-07-04`, regardless of kind; or two identical ranges `2027-07-01..2027-07-07`).
- **Partial overlap (crossing ranges):** $I(a) \cap I(b) \neq \emptyset \land I(a) \not\subset I(b) \land I(b) \not\subset I(a)$ (e.g., `2027-06-01..2027-07-15` vs `2027-07-01..2027-08-31`).

**Invariant E2 (At most one open-ended exception):**

- `endsOn IS NULL` is valid **only** when `kind = use_schedule`.
- At most **one** live `DateException` per venue may have `endsOn IS NULL`. Scheduling a new future regular-week switch atomically end-dates the prior open-ended `use_schedule` on `newStartsOn - 1 day` (making the two disjoint) or is refused with `code: "exception_conflict"`.

**Invariant E3 (Metadata-only `different_hours`):**

- On `kind = different_hours`, `services` may be `null` **only** if `pacingCap != null` or `bookingOpensAt != null`.
- `pacingCap` is valid **only** when `kind = different_hours` and `startsOn === endsOn`.
- A `services: null` exception cannot be saved on a date whose next-outer enclosing exception has `kind = closed` (refused with `code: "cannot_modify_closed_date"`).

**Resolution Theorem (Unique Winner, Zero Ties):**
Let $E(d) = \{ e \mid e.\text{deletedAt} = \text{null} \land d \in I(e) \}$. By Invariant E1, $(E(d), \subsetneq)$ is a finite strict total order:
$$e_1 \subsetneq e_2 \subsetneq \dots \subsetneq e_k$$

- If $E(d) = \emptyset$: use `WeeklySchedule(isDefault = true)` on `weekdayIndexOf(d)`.
- Otherwise, $e_1$ (the unique narrowest interval containing $d$) **wins**:
  - `kind = closed` → `services = []`, `guestMessage = e_1.guestMessage`.
  - `kind = use_schedule` → services of `e_1.scheduleId` on `weekdayIndexOf(d)`, `bookingOpensAt = e_1.bookingOpensAt`, `guestMessage = e_1.guestMessage`.
  - `kind = different_hours` with `services != null` → `e_1.services` (carrying per-service `rules.pacing` and `rules.bufferMinutes`), `pacingCovers = e_1.pacingCap`, `bookingOpensAt = e_1.bookingOpensAt`, `guestMessage = e_1.guestMessage`.
  - `kind = different_hours` with `services == null` → **services** resolve recursively from $E(d) \setminus \{e_1\}$ (or default weekly schedule if empty), while `pacingCovers = e_1.pacingCap`, `bookingOpensAt = e_1.bookingOpensAt`, and `guestMessage = e_1.guestMessage ?? outer.guestMessage` apply on top!

**Worked Matrix of Cases:**

| Existing Exception             | Incoming Exception             | Result on Save                               | Runtime Winner                                        |
| ------------------------------ | ------------------------------ | -------------------------------------------- | ----------------------------------------------------- |
| Default weekly schedule        | `use_schedule` `May 1..∞`      | Allowed                                      | `May 1..∞` from May 1                                 |
| `use_schedule` `May 1..∞`      | `use_schedule` `Jun 1..Aug 31` | Allowed (`[Jun 1, Aug 31] ⊂ [May 1, ∞)`)     | Summer Jun 1–Aug 31; May 1 schedule Sep 1+            |
| `use_schedule` `Jun 1..Aug 31` | `closed` `Jul 4..Jul 7`        | Allowed (`[Jul 4, Jul 7] ⊂ [Jun 1, Aug 31]`) | Closed Jul 4–7; Summer on all other Jun–Aug dates     |
| `closed` `Jul 4..Jul 7`        | `different_hours` `Jul 5`      | Allowed (`[Jul 5, Jul 5] ⊂ [Jul 4, Jul 7]`)  | Open with custom hours on Jul 5; closed Jul 4, 6, 7   |
| `different_hours` `Dec 24`     | `closed` `Dec 24`              | **Refused (`exception_conflict`)**           | UI offers one-click "Replace Dec 24 exception"        |
| `use_schedule` `Jun 1..Jul 15` | `use_schedule` `Jul 1..Aug 31` | **Refused (`exception_conflict`)**           | UI offers "Trim existing to Jun 30" or "Adjust dates" |
| `use_schedule` `May 1..∞`      | `use_schedule` `Sep 1..∞`      | **Refused (`exception_conflict`, E2)**       | UI end-dates May 1 to Aug 31 atomically               |

### 3.2 `AvailabilityBlock` — Target Hierarchy & Conflict Rules (Gates 1, 6, 8)

A block $b$ covers service date $d$ iff:

- If $b.\text{source} = \text{"tonight"}$ (or $b.\text{expiresAt} \neq \text{null}$): $d = b.\text{startsOn}$ (no clock/cron required for expiry).
- Otherwise: $b.\text{startsOn} \le d \land (b.\text{endsOn} = \text{null} \lor d \le b.\text{endsOn}) \land (b.\text{repeatWeekdays} = [] \lor \text{weekday}(d) \in b.\text{repeatWeekdays}) \land d \notin b.\text{excludedDates}$.

Its active minute interval on a covered date is $W(b) = [b.\text{window.from},\; b.\text{window.to})$ if `window != null`, else $[0, 2880)$.

**Cross-Target Composition (Venue vs Service vs Channel vs Section vs Table):**

- Blocks with **different `targetKind`** (e.g., `venue` window 14:00–16:00 + `service: Dinner` + `channel: online` + `section: Patio` + `table: T4`) **always coexist additively**. Reopening one never lifts another.
- If a broader `venue` block or `DateException(kind = closed)` already covers every date and time of a new narrower `service`/`section`/`table` block, save is allowed and the UI shows a non-blocking `AlreadyClosedNotice` (preserving `alreadyClosed` / `stillClosedAfterReopen`).
- **Runtime gate mapping (preserving ADR-037 & exact V1 behavior):**
  - Whole-day `channel` block (`window = null`): clears `bookingOpen[ch] = false` → **Gate 1 (`booking_off`)**.
  - Windowed `channel` block (`window != null`): recorded as closure band → **Gate 6 (`blocked`)**.
  - Whole-day `venue` block (`window = null`): empties `day.services` + records band → **Gate 3 (`closed`)**.
  - Whole-day `service` block (`window = null`): removes that `venueServiceId` from `day.services` + records band → **Gate 3 (`closed`)** if no services remain, or **Gate 5 (`outside_service`)** if other services run (identical to V1 `resolve-day.ts`).
  - Windowed `venue` or `service` block (`window != null`, including Tonight `close_early` `[closeAt, 2880]`): recorded as closure band → **Gate 6 (`blocked`)**.
  - `section` block: `expandSectionBlocks` resolves `sectionId` to the section's current `tableIds` before the engine runs; `section` and `table` blocks remove matching tables in `freeTables` → **Gate 8 (`no_table`)**.

**Same-Target Conflict Refused on Save (`422 invalid-config`, `code: "block_conflict"`):**
For any two distinct live `AvailabilityBlock`s $a \neq b$ in the same venue:

- They **share a target** iff:
  - Both `venue`; OR
  - Both `service` with `a.venueServiceId === b.venueServiceId`; OR
  - Both `channel` with `a.channels ∩ b.channels ≠ ∅`; OR
  - Both `section` with `a.sectionId === b.sectionId`; OR
  - Both `table` with `a.tableIds ∩ b.tableIds ≠ ∅`.
- If $a$ and $b$ share a target **AND** share at least one covered date $d$ (checked over their date intersection, capped at `SCOPE_HORIZON_DAYS = 366` for open-ended rules) **AND** their minute windows intersect ($\max(W(a).\text{from}, W(b).\text{from}) < \min(W(a).\text{to}, W(b).\text{to})$):
  - **REFUSE ON SAVE** with `code: "block_conflict"`, naming both block IDs, the shared target, the first conflicting date, and the overlapping minute band.
- **Tonight `close_early` convenience:** When `POST /tonight` saves a `close_early` block (`[closeAt, 2880]`), any existing Tonight `stop_window` (`source = tonight`) on the same target whose window is strictly subsumed by `[closeAt, 2880]` is automatically soft-deleted in the same transaction; overlapping a manual Manager block still returns `block_conflict` so a Host cannot silently alter a Manager's scheduled closure.

---

## 4. Tonight Lower-Pacing Home

Per Owner default #1, Tonight lower pacing is stored on a one-date `DateException` (`kind = different_hours`, `startsOn = endsOn = currentServiceDate`):

| Existing State on `today`                                                                                  | `POST /tonight` (`{ type: "pacing", covers }`)                                                                                                                                                                              | `DELETE /tonight/:ruleId` (`endTonight`)                                                               |
| ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| No single-date `DateException` on `today`                                                                  | Creates `DateException(id: body.ruleId, kind: different_hours, startsOn: today, endsOn: today, services: null, pacingCap: covers, source: tonight, expiresAt: dayBoundary)`. Inherits today's schedule/range services live. | Soft-deletes the `DateException` row (`deletedAt = now`).                                              |
| Existing single-date `DateException(kind = different_hours)` (e.g. holiday hours or `#10481` release time) | Updates `pacingCap = covers` in place on that exception (records `{ tonightPacingOverlay: { exceptionId, previousPacingCap } }` in `AvailabilityChange.inverse` and returns that exception's ID as `ruleId`).               | Clears `pacingCap = null` on the exception without deleting its custom `services` or `bookingOpensAt`. |
| Existing single-date `DateException(kind = use_schedule)`                                                  | Materializes that schedule's weekday services into `different_hours` on `today` with `pacingCap = covers` (storing original `scheduleId` in audit metadata so `endTonight` restores `kind = use_schedule`).                 | Restores `kind = use_schedule, scheduleId, services: null, pacingCap: null`.                           |
| Existing single-date `DateException(kind = closed)`                                                        | Refused with `422 invalid-config` (`code: "day_closed"`) — cannot pace a closed day.                                                                                                                                        | N/A                                                                                                    |

Engine behavior in `packages/availability/src/slot-rules.ts` (`pacingRefusal`) is unchanged: `day.pacingCovers` comes from `winningException.pacingCap ?? undefined` and lowers the venue cap via `Math.min(rule?.maxCoversPerSlot ?? Infinity, coverCap ?? Infinity)`. Per-service caps (`service.pacing`) continue to apply independently on their own window.

---

## 5. Live Data Migration Plan & First-Written Equality Test

### 5.1 First-Written Equality Test (Mandatory TDD Gate)

Before implementing live writes or running any migration, Child 2 writes **`packages/availability/src/__tests__/config-fold-equality.test.ts`** (pure fast-check property + scenario suite) and Child 3 writes **`services/reservations/src/services/availability-fold-migration.integration.test.ts`** (real Postgres round-trip).

Both invoke the shared exported verifier **`assertResolvedDayEquality(oldSnapshot, newSnapshot, fromDate, toDate, now)`**:

- **Date horizon:** `[today - 1, max(today + 366, min(maxRuleEndDate, today + 730))]` (minimum 368 consecutive service dates in the venue's `ianaTimezone`, covering yesterday's past-midnight tail and the full `SCOPE_HORIZON_DAYS` horizon).
- **Per-date canonical projection asserted equal for every date `d`:**
  1. `services` (sorted by `opensAt`): exact equality on `{ venueServiceId, name, opensAt, lastSeatingAt, closesAt, seating, bookingTypes (sorted), pacing, bufferMinutes }`. (Row IDs `scheduleServiceId` vs `weeklyScheduleServiceId` are intentionally excluded.)
  2. `bookingOpen`: exact equality on `{ online, phone, waitlist }`.
  3. `pacingCovers`: exact equality (`number | undefined`).
  4. `guestMessage`: exact equality (`string | undefined`).
  5. **Normalized closed minute intervals:** for `venue`, every `venueServiceId`, every channel (`online | phone | waitlist`), and every active `tableId` (after `expandSectionRules` on V1 and `expandSectionBlocks` on V2), sort and merge adjacent/overlapping `[from, to)` closure bands and assert exact interval-list equality.
  6. **Pipeline agreement (`runPipeline` vs `runPipelineV2`):** for sampled seatings across every date and both channels (`online`, `phone`), assert identical `{ outcome, code, stoppedAt, softLimits }` — with the single documented exception when `d === today` has an active Tonight `close_early` rule, where bookability (`outcome === "available"`) and stranded/runs-into-closure sets MUST match identically while the refusal code for `minute >= closeAt` intentionally normalizes from Gate 5 (`outside_service`) to Gate 6 (`blocked`).

### 5.2 Deterministic Overlap Reconciliation (`foldV1ToV2`)

Legacy rows that violate V2 save invariants are reconciled deterministically during migration without altering any resolved day:

1. **Undated `ScheduleAssignment`s & day-named schedules:**
   - For each weekday `d ∈ 0..6`, pick the winning undated assignment (live schedule, highest `precedence`, first listed on tie — matching `assignmentFor` in `resolve-day.ts`).
   - Emit its `hoursOn(row, d)` services (with `rules.pacing` and `rules.bufferMinutes`) into `WeeklySchedule(isDefault = true)` (`id` preserved from the live `isRegular` schedule).
2. **Dated `ScheduleAssignment`s (including competing `precedence` & weekday filters):**
   - Walk `[today - 1, maxDatedEnd]` (plus unbounded tail if an open-ended dated assignment exists). On each date, compute the winning dated assignment vs default weekday result.
   - Where a dated assignment filters to a subset of weekdays (e.g. Fri–Sat only Jun 1–Aug 31), synthesize a named `WeeklySchedule(isDefault = false)` blending the alternate's filtered weekdays with the default's other weekdays, then emit one contiguous `DateException(kind = use_schedule)` covering the range.
   - Coalesce maximal contiguous runs of the same winning schedule into **pairwise disjoint** bounded `DateException(kind = use_schedule)` ranges (and at most one trailing open-ended `DateException(kind = use_schedule, endsOn = null)`).
3. **Overlapping `special_hours`, `use_schedule`, whole-day venue `closure`, `repeat`, and `skip` rows:**
   - Evaluate `activeRules(v1.dateRules, d)` across all dates covered by day-level rules (honouring `skip` rows, `seriesId` one-date edits, `closure > special_hours > use_schedule` layering, and `createdAt` last-wins).
   - Trim losing earlier overlapping ranges so surviving intervals form a **laminar family** (strictly nested or disjoint).
   - Preserve original `DateRule.id` on the winning/unsplit rule. If a rule holding `ClosureOutcome` rows is split into multiple date fragments, re-key outcomes by booking date (`carryByDate` semantics) and record the split in `reconciliations[]`.
4. **Overlapping same-target `AvailabilityBlock`s (`service`, `channel`, `section`, `table`, windowed/repeating/open-ended `venue`):**
   - If block B is completely subsumed by block A (same target, every date and window covered by A): keep A live; soft-delete B (`deletedAt = now`) if B has `ClosureOutcome`s (preserving B's row for FK integrity), else omit B.
   - If A and B partially overlap: subtract B's covered dates (via range split or `excludedDates`) or disjoint time windows from A so the normalized union of closed intervals is 100% identical while satisfying the no-same-target-overlap invariant.
5. **Soft-deleted `DateRule`s with existing `ClosureOutcome` rows:**
   - Migrate every soft-deleted `DateRule` that has ≥1 `ClosureOutcome` into its corresponding `DateException` or `AvailabilityBlock` with the **same `id`** and original `deletedAt`, and backfill `ClosureOutcome.dateExceptionId` or `ClosureOutcome.availabilityBlockId`.
6. **Legacy-only venues (`source === "legacy"`, never backfilled to ADR-030 rows):**
   - Run `planVenueMigration(venue, now)` first and feed its output into `foldV1ToV2`. Venues with `source === "empty"` remain empty; venues with `source === "unreadable"` are logged as `outcome: "unreadable"` and skipped safely.

### 5.3 Migration CLI (`services/reservations/src/scripts/fold-availability-config.ts`)

Follows the `backfill-availability.ts` operational pattern:

- **Dry-run by default** (`pnpm db:fold-availability` / `node dist/scripts/fold-availability-config.js`): runs `foldV1ToV2`, executes `assertResolvedDayEquality` across the 368-day horizon in memory, logs per-venue JSON `{ venueId, outcome: "would_migrate" | "already_migrated" | "mismatch" | "unreadable", counts, reconciliations, mismatches }`, and writes nothing.
- **Apply mode** (`--apply`): processes one venue per `inVenueTransaction` (ADR-026 RLS), inserts V2 rows, backfills `ClosureOutcome.{dateExceptionId, availabilityBlockId}`, re-reads the persisted V2 rows through `loadAvailabilitySnapshotV2`, runs `assertResolvedDayEquality` **inside the transaction before commit**, and **rolls back** if any mismatch occurs (exiting code 1). Idempotent: skips venues that already have a live `WeeklySchedule(isDefault = true)`.

### 5.4 Rollback Plan

- **Stages 1–6 (before Stage 7 cleanup):** V1 tables (`schedules`, `schedule_services`, `schedule_assignments`, `date_rules`, `date_rule_tables`) are never dropped or mutated destructively.
  - During Stage 3 (dual-write + shadow-read): set `AVAILABILITY_CONFIG_V2_SHADOW=false` and `AVAILABILITY_CONFIG_V2_DUAL_WRITE=false`. Instant, zero data loss.
  - During Stage 4–6 (V2 live reads/writes): if an emergency rollback is needed, flip `AVAILABILITY_CONFIG_V2_READ=false` after running `fold-rollback-to-v1.ts` (projects V2 tables back to V1 rows for any venue whose `availabilityVersion` advanced since cutover; verifies 368-day equality in reverse before committing).
- **Stage 7 (contract):** Executed only after ≥7 days of zero-error V2 production operation, with a full pre-drop `pg_dump` snapshot of the five legacy tables.

---

## 6. Disposition of Adjacent Systems

| System                                                       | Disposition                                                  | Exact Code Changes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------ | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`ClosureOutcome` links**                                   | **Dual nullable FKs → XOR `CHECK` + partial unique indexes** | Preserve `DateRule.id` as `DateException.id` or `AvailabilityBlock.id` during migration so in-flight BullMQ `CLOSURE_NOTICE` / `CLOSURE_REFUND` jobs, call-list URLs, and refund retries resolve seamlessly. Update `closure-command.ts`, `closure-carry-outcomes.ts` (`rekey`), `closure-reopen-date.ts` (`carryByDate`), `closure-given-back.ts`, `closure-changes.ts`, `closure-notice-store.ts`, `closure-refund-store.ts`, `closure-outcome-sweep-store.ts`, `manage-rebook-deps.ts` (`findCancelOutcome` reads `guestMessage` from `dateException ?? availabilityBlock`), and `stripe-webhook.ts`. |
| **`AvailabilityChange` history & revert** (Owner default #3) | **Old rows read-only; new rows `inverse.version = 2`**       | Keep all pre-fold rows (`inverse.version = 1`) intact in `availability_changes`. In `services/reservations/src/services/availability-changes.ts`: `listAvailabilityChanges` sets `revertible: false` whenever `(r.inverse as { version?: number })?.version !== 2`; `readInverse` accepts only `version === 2` (restoring `venueServices`, `weeklySchedules`, `weeklyScheduleServices`, `dateExceptions`, `availabilityBlocks`); attempting to revert a `version === 1` entry returns `409 Conflict` with existing `code: "not-revertable"`.                                                             |
| **`VenueHolidayDecision`**                                   | **Unchanged**                                                | Table (`venue_holiday_decisions`), service (`holiday-decision.ts`), and 3 endpoints (`holiday-decisions.ts`) stay untouched. Only `apps/hospitality/src/components/availability/use-holiday-decision.ts` (`tidyAfter`) updates to clear/reopen a `DateException` instead of a `DateRule`.                                                                                                                                                                                                                                                                                                                |
| **ADR-032 section membership**                               | **Elevated to first-class `targetKind = "section"`**         | Supersedes ADR-032's `targetKind = "tables"` + `sectionId` overload while preserving its live-membership guarantee: `AvailabilityBlock(targetKind = "section", sectionId)` writes zero `availability_block_tables` rows; `expandSectionBlocks` expands `sectionId` to live `Table.id[]` before Gate 8; `materialiseSectionBlocks` (replacing `section-closure-materialise.ts`, called by `floor-plan-section.ts` & `floor-plan.ts`) locks `venues` and converts live `section` blocks to `targetKind = "table"` with join rows and a non-revertable `section_closure_materialised` `AvailabilityChange`. |

---

## 7. Zero-Downtime Cutover Order

All deploys run expand → shadow → cutover → contract so `main` stays green on every PR and rolling deployments never observe a schema/code mismatch:

1. **Stage 0 (Prerequisites):** Land `#10476` (single 8-gate pipeline; delete legacy orderings in `slots.ts` and `trace-day.ts`), `#10479`, and `#10480`.
2. **Stage 1 (DB Expand + V2 Types — `#12835`):** Additive Prisma migration adding the 5 V2 tables + FORCE RLS + FK indexes + nullable `ClosureOutcome` V2 FKs; V2 Zod schemas in `@mbe/types`. Zero runtime traffic changes.
3. **Stage 2 (Pure V2 Engine + Equality Test — `#12836`):** Write `config-fold-equality.test.ts` first; implement `resolveDayV2`, `validateConfigV2`, `expandSectionBlocks`, `foldV1ToV2`, and `projectLegacyOperatingHoursV2` in `@mbe/availability`.
4. **Stage 3 (Backfill + Dual-Write + Shadow-Read — `#12837`):** Ship `fold-availability-config.ts` (`--dry-run` → `--apply`). Enable `AVAILABILITY_CONFIG_V2_DUAL_WRITE=true` (every V1 mutation mirrors to V2 in the same transaction) and `AVAILABILITY_CONFIG_V2_SHADOW=true` (`loadAvailabilitySnapshot` compares V1 vs V2 snapshots and logs `availability_v2_shadow_mismatch`). Soak ≥48h in staging & production until mismatch count is strictly 0.
5. **Stage 4 (Reservations API, Store & PAT Guard Cutover — `#12838`):** Flip `AVAILABILITY_CONFIG_V2_READ=true` (V2 becomes source of truth for `loadAvailabilitySnapshot`, `availability-config`, `availability-commit`, `closure-command`, `tonight-command`, `availability-changes`, `section-closure-materialise`, `seed.ts`, `demo-venue.ts`).
   - **Wire compatibility during rolling deploy:** Expose V2 config shape on `GET/PUT /api/v1/venues/:id/availability/config` (and V2 exception/block payloads on `/closures`, `/closures/impact`, `/closures/batch`, `/tonight`), keeping a thin request/response adapter behind an `Accept` / versioned query or dual-endpoint prefix (`/api/v2/venues/:id/availability/*` OR additive fields) until Stages 5–6 deploy. Specifically, adding clean V2 endpoints under `/api/v1/venues/:id/availability/v2/*` (or `/weekly-schedules`, `/date-exceptions`, `/blocks` alongside existing `/closures` and `/tonight`) lets old browser bundles and old `services/agent` pods continue calling V1 endpoints during rolling deploy without a single 400/422!
   - **PAT guard (`pat-auth.ts`, `pat-write-scope.ts`, `closure-table-pause.ts`):** Update `isTablePauseSave`, `isTablePauseResume`, and `isTablePause` to validate `AvailabilityBlock(targetKind: "table", window: null, repeatWeekdays: [])` with `_count.tables > 0`.
6. **Stage 5 (Agent Tools, MCP & Form-Chat Adapters — `#12839`):**
   - Update all 18 availability tools in `services/agent/src/routes/`:
     - `gen-agent-availability-tools.ts` (`list_tonight_changes`, `list_upcoming_changes`, `change_tonight_availability`, `end_tonight_change`, `undo_availability_change`), `gen-agent-week-changes.ts`
     - `gen-agent-closure-tools.ts` & `gen-agent-closure-support.ts` (`list_closures`, `close_dates`, `set_special_hours` — now reads `WeeklyScheduleService` directly instead of `servicesOn`, `reopen_closure`)
     - `gen-agent-pause-tools.ts` (`pause_online_booking`, `resume_online_booking`, `pause_tables`, `resume_tables`)
     - `gen-agent-schedule-tools.ts` (`close_repeating_days`, `set_regular_hours` — deletes the `dayHours.sets.length > 0` refusal because weekday rows are first-class!)
     - `gen-agent-briefing-tools.ts` (`get_night_summary`), `gen-agent-undo.ts` & `gen-undo-window.ts`
   - Update MCP write tools in `services/agent/src/routes/mcp-write-tools.ts` (`pause_tables`, `resume_tables`) to target `AvailabilityBlock(targetKind: "table")`.
   - Update the 4 frontend form-chat adapters (`hours-chat-adapter.ts`, `close-chat-adapter.ts`, `special-dates-chat-adapter.ts`, `booking-rules-chat-adapter.ts`).
   - Run the ADR-065 chat eval gate.
7. **Stage 6 (Manager UI Cutover — `#12840`):** Ship the 3-concept Manager pages and components in `apps/hospitality/src/components/availability/` (can run in parallel with Stage 5 once Stage 4 lands). Keep legacy route redirects (`/availability/hours` → `/availability/schedules`, `/availability/seasonal*` → `/availability/schedules`, `/availability/special-dates` → `/availability/exceptions`, `/availability/closures` → `/availability/blocks`).
8. **Stage 7 (Contract & Cleanup — `#12841`):** After ≥7 days of clean production traffic on V2: remove feature flags and V1 adapters; drop `closure_outcomes.date_rule_id` and add XOR `CHECK` (`NOT VALID` → `VALIDATE CONSTRAINT`) + partial unique indexes; drop `date_rule_tables`, `date_rules`, `schedule_assignments`, `schedule_services`, `schedules`; confirm ADR-041 and supersede ADR-030 decision 1, ADR-031, and ADR-032.

---

## 8. Manager UI Flows for the Three Concepts

All screens follow ADR-044 (every refusal offers a path to fix it), ADR-046 (one primary button in page header), ADR-047 (form actions bottom-right, secondary then primary), ADR-048 (breadcrumbs match sidebar and page title), ADR-049 (shared body/state/overlay pattern), ADR-050 (Rialto tokens only), and ADR-054 (row control heights).

### 8.1 Information Architecture (`AvailabilityHubPage` & `AvailabilityRail`)

The 5-row hub simplifies to **3 core concepts** + **Booking rules** + **Inspection tools**:

| Sidebar / Hub Section | Route (Legacy Redirects)                                     | Concept                                                                                             | Primary Action (Header)                                   |
| --------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| **Overview**          | `/availability`                                              | Hub summary + `DateCheck` ("Which rule decides a date?") + `OnlinePausedPill` / `ResumePauseDialog` | Quick menu: Add date exception / Add block / Pause online |
| **Weekly schedules**  | `/availability/schedules` (redirects `/hours`, `/seasonal*`) | Concept 1 (`WeeklySchedule` + `WeeklyScheduleService`)                                              | `Save changes` / `+ New alternate schedule`               |
| **Date exceptions**   | `/availability/exceptions` (redirects `/special-dates`)      | Concept 2 (`DateException`) + `UpcomingHolidays` (`VenueHolidayDecision`)                           | `+ Add date exception`                                    |
| **Blocks**            | `/availability/blocks` (redirects `/closures`)               | Concept 3 (`AvailabilityBlock`) + `PauseOnlineDialog`                                               | `+ Add block`                                             |
| **Booking rules**     | `/availability/booking-rules`                                | Venue-wide `Venue.settings` (advance window, lead time, max party size, venue pacing)               | `Save rules`                                              |
| **Calendar**          | `/availability/calendar`                                     | Month/week view + 3-layer "Why this day" drawer                                                     | `+ Add exception`                                         |
| **Explain & Walk**    | `/availability/explain`, `/availability/explain/walk`        | Day trace + 8-gate pipeline walkthrough (ADR-043)                                                   | —                                                         |
| **History**           | `/availability/history`                                      | Continuous `AvailabilityChange` log (`version: 1` read-only badge; `version: 2` Undo)               | —                                                         |
| **Floor plans**       | `/availability/floor-plans`                                  | Tables & sections (unchanged)                                                                       | `+ New floor plan`                                        |

### 8.2 Flow 1 — Weekly Schedules (`/availability/schedules`)

- **Default Weekly Schedule:** Renders the 7-day service matrix directly from `WeeklyScheduleService` rows (Mon–Sun × `VenueService`). Each service edits opening, last seating, closing, seating interval/fixed times, channels (`online`, `phone`), per-service pacing cap, and `bufferMinutes` (`ServicePacingFields`). No `ScheduleAssignment`, no `precedence`, no `dayHours` sets.
- **Schedule a future regular-hours change:** "Apply starting on a date…" opens a drawer that creates a new named `WeeklySchedule` + open-ended `DateException(kind: use_schedule, startsOn, endsOn: null)` (automatically end-dating any existing open-ended `use_schedule` on `startsOn - 1` in one atomic save, with live `DraftPreview` + stranded-booking check).
- **Alternate Schedules:** Pure 7-day templates ("Summer hours", "Holiday week") with Edit, Duplicate, Delete (guarded if referenced by a live `DateException`), Compare Services across schedules, and **"Apply to dates…"** (opens Add Date Exception pre-filled with `kind = use_schedule`).

### 8.3 Flow 2 — Date Exceptions & Holidays (`/availability/exceptions`)

- **Create / Edit Date Exception Drawer (Step 1):**
  - Pick **When**: One date (`startsOn = endsOn`) or Date range (`startsOn..endsOn`, bounded; open-ended offered only on "Use another schedule").
  - Pick **Type**:
    1. **Closed all day** (`kind = closed`) + optional `guestMessage` & `staffNote`.
    2. **Different hours** (`kind = different_hours`) — seeded from that date's baseline schedule; Manager edits services, hours, seating, channels, per-service pacing/buffer (and on single dates, optional `pacingCap`; future `#10481` `bookingOpensAt`).
    3. **Use another schedule** (`kind = use_schedule`) — picks an alternate `WeeklySchedule`.
  - **Conflict recovery (ADR-044):** If the draft collides with an existing exception (`exception_conflict`), inline banner names the conflicting exception and its overlapping dates and offers two direct fixes: **(a) Replace / trim conflicting exception** (atomic single-transaction save) or **(b) Adjust dates**.
- **Closure Outcomes (Step 2 — `CloseStepTwo`):**
  - Triggered automatically whenever a `closed`, shortened `different_hours`, or shortened `use_schedule` exception affects ≥1 future reservation (same live impact preview + `combineImpacts` for batch multi-date creation).
  - **Affected groups (`<date>:closed` vs `<date>:shortened`):**
    - `closed` group options: **Cancel & notify** (`cancel` — triggers `CLOSURE_REFUND` for held deposits), **Keep & notify** (`keep_notify`), **Keep without telling** (`keep_silent` + mandatory acknowledgement checkbox).
    - `shortened` group options: **Move to nearest open time** (`move` — disabled if any reservation has `proposedStart === null`, listing the blocked bookings), **Cancel & notify**, **Keep & notify**, **Keep without telling**.
  - **Short-notice & preview:** Urgent banner (<6h → email + SMS), collapsible live `CloseNoticePreview` (email + SMS in guest's booked `locale` and `originHost` brand), `GivenBackChoice` when editing an exception frees previously cancelled dates, idempotent `Idempotency-Key` retry handling (`useDecisionsSession`, `useSaveAttempts`, `LeaveSaveDialog`), 10s Undo toast when zero guests were notified, and post-save **Call List** (`CallListDialog`) + **Retry Refunds** (`retryClosureRefunds`).
  - **Reopen:** Reopening a single date of a bounded `closed` range splits the range (`rangeAround`) and carries outcomes per booking date (`carryByDate`); offers `tellCancelledGuests` checkbox when upcoming cancelled guests exist.
- **Upcoming Holidays (`UpcomingHolidays`):** Unchanged decision strip (`Open as usual` → `VenueHolidayDecision`; `Closed` / `Different hours` → `DateException` with `holidayKey`).

### 8.4 Flow 3 — Blocks, Pause Online & Tonight (`/availability/blocks` & `TimelinePage`)

- **Create / Edit Block Drawer (Step 1):**
  - Pick **What to block (`targetKind`)**:
    - **Whole venue** (time window, repeating days, or "until I reopen" — whole-day bounded venue closures guide the Manager to Date Exceptions or seamlessly route there).
    - **Service** (`venueServiceId`, all-day or time window).
    - **Booking channel** (`online`, `phone`, `waitlist` — also reachable via `PauseOnlineDialog` with `source = pause`, powering `OnlinePausedPill` and `OnlinePausedBanner`).
    - **Section** (`sectionId` — shows live table count from `FloorPlanSection`; updates live when floor plan changes, materialises to `table` block if section is deleted).
    - **Specific tables** (`tableIds`, grouped by section).
  - Pick **When**: One date, Date range, Repeating weekdays (`repeatWeekdays`), or Until I reopen (`endsOn = null`), plus Time window (All day or `from`–`to`).
  - **Single-date skip / restore on a repeating block:** Edits `excludedDates` in place (one click; no `skip` rows or `seriesId` children).
  - **Conflict recovery (ADR-044):** Same-target overlap returns `block_conflict` with direct "Edit existing block" or "Adjust window/dates" actions. Cross-target broader coverage shows non-blocking `AlreadyClosedNotice`.
  - **Closure Outcomes (Step 2):** Any `venue`, `service`, `section`, or `table` block affecting ≥1 future reservation enters the exact same **Step 2 (`CloseStepTwo`)** flow (cancel / move for windowed blocks / keep & notify / keep silent, notice preview, call list, refund retry). `channel` blocks affect no existing reservations (skip Step 2, offer 10s Undo).
- **Tonight Drawer (`TimelinePage` → `TimelineTonight` + `TonightControl`):**
  - Keeps all 5 instant Host controls, backed by the 3 concepts:
    1. **Pause online** → `AvailabilityBlock(targetKind: channel, channels: ["online"], window: null, source: tonight, expiresAt)`
    2. **Close early** → `AvailabilityBlock(targetKind: venue | service, window: { from: closeAt, to: 2880 }, source: tonight, expiresAt)` → if bookings affected, opens `TonightDecisionsDialog` (Step 2 cancel / move / keep & notify / keep silent + Call List toast).
    3. **Stop booking window** → `AvailabilityBlock(targetKind: venue, window: { from, to }, source: tonight, expiresAt)`
    4. **Block tables / section** → `AvailabilityBlock(targetKind: table | section, window, source: tonight, expiresAt)`
    5. **Lower pacing** → One-date `DateException(kind: different_hours, pacingCap, source: tonight, expiresAt)` (merges cleanly onto any existing `different_hours` exception on `today` without overwriting hours; `endTonight` clears `pacingCap` or soft-deletes if pacing-only).
  - **Host Emergency Close (`Venue.hostEmergencyClose`):** Single-date `DateException(kind: closed, startsOn: today, endsOn: today)` via `CloseDialog(hostLocked)` with Step 2 outcomes.

### 8.5 Calendar ("Why This Day"), Explain/Walkthrough & History

- **Calendar Day Drawer (`AvailabilityDayDrawer`):** Displays at most 3 clean layers:
  1. **Day schedule:** Default Weekly Schedule OR winning `DateException` (Closed / Different hours / Schedule name), with optional Tonight `pacingCap` badge.
  2. **Blocks:** Active `AvailabilityBlock`s (tagged by target + "Tonight · expires at …" when `expiresAt != null`).
  3. **Quick actions:** Add/edit exception, Add block, Explain day.
- **Explain & Walkthrough (`explain-day.ts`, `walk-gates.ts`):** Gate 1 & Gate 6 link to `/availability/blocks`; Gate 3 links to `/availability/schedules` or `/availability/exceptions`; Gate 8 links to `/availability/blocks` (when blocked) or `/availability/floor-plans`.
- **History (`/availability/history`):** Renders pre-fold (`version: 1`) and post-fold (`version: 2`) rows seamlessly; pre-fold rows show a quiet "Before schedule fold — read-only" label with Undo disabled.

---

## 9. Drafted ADR Supersessions (Apply in Stage 7 `#12841`)

Until Stage 7 completes, ADR-041 remains `provisional: true` and ADR-030, ADR-031, and ADR-032 stay in force. Stage 7 applies these exact changes:

1. **`docs/adr/ADR-041-venue-config-folds-into-three-concepts.md`**: Remove `provisional: true` from frontmatter; add `supersedes: ADR-031, ADR-032` and `amends: ADR-030`; replace provisional banner with confirmation date & Stage 7 PR link.
2. **`docs/adr/ADR-030-availability-layered-rows-pure-engine.md`**: Update frontmatter `amended_by: ADR-037, ADR-041`; add note under Decision 1 stating that the six V1 layer tables (`Schedule`, `ScheduleService`, `ScheduleAssignment`, `DateRule`, `DateRuleTable`) are superseded by ADR-041's three concepts (`WeeklySchedule`/`WeeklyScheduleService`, `DateException`, `AvailabilityBlock`/`AvailabilityBlockTable`), while Decisions 2 (FKs + versioned JSONB), 3 (pure `@mbe/availability` engine, as amended by ADR-037), and 4 (`Venue.availabilityVersion` CAS + `AvailabilityChange`) remain active.
3. **`docs/adr/ADR-031-regular-week-service-days-and-hour-sets.md`**: Set frontmatter `status: superseded`, `superseded_by: ADR-041`, remove `provisional: true`; add supersession banner noting `ScheduleService.{weekdays, dayHours}` is replaced by explicit per-weekday `WeeklyScheduleService` rows.
4. **`docs/adr/ADR-032-section-closure-is-a-tables-rule-that-remembers-its-section.md`**: Set frontmatter `status: superseded`, `superseded_by: ADR-041`, remove `provisional: true`; add supersession banner noting `section` is now a first-class `AvailabilityBlockTarget` (preserving live expansion via `expandSectionBlocks` and delete-time materialisation via `materialiseSectionBlocks`).
5. **`docs/adr/README.md`**: Update rows:
   - `ADR-030`: `amended (by ADR-037, ADR-041)`
   - `ADR-031`: `superseded (by ADR-041)`
   - `ADR-032`: `superseded (by ADR-041)`
   - `ADR-041`: `active`

---

## 10. Dependency-Ordered Child Issues

> None of the implementation child issues should be labelled `ready` until this design PR is approved/merged and `#10476`, `#10479`, and `#10480` have landed.

| Stage     | Issue    | Title                                                                                                            | Depends On                                                |
| --------- | -------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| 1         | `#12835` | `feat(availability): add ADR-041 folded schema tables, RLS policies and V2 Zod contracts`                        | `#10478` design approval, `#10476`, `#10479`, `#10480`    |
| 2         | `#12836` | `feat(availability): implement V2 engine resolver, laminar conflict validation and V1-vs-V2 equality suite`      | `#12835`                                                  |
| 3         | `#12837` | `feat(availability): add dry-run/apply config fold migration script and shadow-read verification`                | `#12836`                                                  |
| 4         | `#12838` | `feat(availability): switch reservations config store, closure/tonight commands, revert and PAT guard to V2`     | `#12837` (+ ≥48h clean shadow soak)                       |
| 5         | `#12839` | `feat(agent): update availability chat tools, MCP table-pause tools and form-chat adapters for ADR-041`          | `#12838`                                                  |
| 6         | `#12840` | `feat(hospitality): rebuild Manager availability pages for weekly schedule, date exceptions and blocks`          | `#12838` (parallel with `#12839`)                         |
| 7         | `#12841` | `chore(availability): drop legacy V1 availability tables, add ClosureOutcome XOR constraint and confirm ADR-041` | `#12839`, `#12840` (+ ≥7d clean V2 soak)                  |
| Follow-up | `#12842` | `feat(availability): per-service turn times and party size range (follow-up to #10478)`                          | `#12838` (out of scope of `#10478`, per Owner default #2) |

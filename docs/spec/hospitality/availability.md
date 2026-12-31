# Hospitality Availability

Living spec of shipped behavior across Hospitality, `@mbe/availability`, `@mbe/types`, and `@mbe/reservations-service`.

## Data Model & Pipeline

Three concepts (ADR-041) in [schema](../../../services/reservations/prisma/schema.prisma):

- **Weekly schedule** (`WeeklySchedule`, `WeeklyScheduleService`): 7-day rows (`0` Sun–`6` Sat). One live `isDefault` per venue; alternates apply only via `DateException(use_schedule)`.
- **Date exception** (`DateException`): `closed`, `different_hours`, or `use_schedule`. `services: null` on `different_hours` inherits baseline hours for `pacingCap` (single date) or `bookingOpensAt`.
- **Block** (`AvailabilityBlock`, `AvailabilityBlockTable`): window or whole-day closure on `venue`, `service`, `channel`, `section`, or `table` (recurrence, `excludedDates`, open-ended, or `expiresAt`).
- **Side tables**: `VenueHolidayDecision` (outside config/engine), `AvailabilityChange` (audit/undo).

**8-gate pipeline** (ADR-037, [gates](../../../packages/availability/src/pipeline/reason-codes.ts)): `venue_gate` → `booking_window` → `resolve_day` → `service_filter` → `seating_times` → `blocks` → `guest_access` → `capacity`. Soft overrides (ADR-039): `party_size`, `after_last_seating`, `pacing`. Phone skips `booking_window` and seating grid (ADR-038).

## Routes & Auth

Mounted at `/availability` ([routes](../../../apps/hospitality/src/main.tsx)), built via [address](../../../apps/hospitality/src/components/availability/availability-address.ts):

- **Hub**: `/availability` (Today line, Close/Pause, date check, 5 rows in winning order).
- **Editors**: `/schedules` (Manager), `/exceptions`, `/blocks` (Host read-only).
- **Views**: `/calendar`, `/booking-rules`, `/history`, `/explain`, `/explain/walk`, `/floor-plans` (Manager).
- **Redirects**: `/hours`, `/seasonal*` → `/schedules` (`compare` → `?view=compare`); `/special-dates` → `/exceptions`; `/closures` → `/blocks`; `/map` → `/availability`; `?tab=`, `?action=addSchedule` and `?closeSection=` go to the page that took over the job. An old `from=setup` is ignored.
- **API**: reads require venue membership; writes (`putConfigV2`, `previewAvailabilityV2`, holiday `set`/`clear`) require Manager ([config](../../../services/reservations/src/routes/availability-config.ts), [holidays](../../../services/reservations/src/routes/holiday-decisions.ts)).

## Invariants & Tests

- **Validation**: one live `isDefault`; no overlapping weekday services; laminar live `DateException` spans (narrower wins, ≤1 open-ended `use_schedule`); `pacingCap` single-date `different_hours` only; `services: null` needs `pacingCap`/`bookingOpensAt`, fails on `closed`; same-target overlapping blocks refused (`block_conflict`), cross-target additive; `partyRange.max <= Venue.settings.maxPartySize` ([test](../../../packages/availability/src/__tests__/validate-config-v2.test.ts)).
- **Engine**: closed days, table blocks, pacing caps, per-service `partyRange`/`durationRules`, past-midnight service date ([test](../../../packages/availability/src/__tests__/engine-v2.test.ts)).
- **Concurrency & undo**: `expectedVersion` (`409`); only `inverse.version === 2` reverts, `v1` returns `409 not_revertable` ([service](../../../services/reservations/src/services/availability-changes.test.ts), [e2e](../../../apps/hospitality/e2e/availability-v2.spec.ts)).
- **Holidays**: idempotent `VenueHolidayDecision`, Host read-only, never alters version/engine; cascades on delete ([rls](../../../services/reservations/src/services/holiday-decision.integration.test.ts), [cascade](../../../services/reservations/src/services/venue-delete-availability-cascade.integration.test.ts)).
- **Hub, rail & Host**: 5 ordered rows, date check marks winner, no duplicate pause, Host read-only, focus lands on heading/return row ([hub](../../../apps/hospitality/src/pages/AvailabilityHubPage.test.tsx), [rail](../../../apps/hospitality/e2e/availability-rail.spec.ts)).
- **Today & Tonight**: omits duplicate online pause under banner ([banner](../../../apps/hospitality/src/components/availability/TodayLine.banner.test.tsx)); `?tonight=open` opens once and strips param ([tonight](../../../apps/hospitality/src/components/availability/TimelineTonight.test.tsx)).
- **Phone & closures**: lines collapse by default, hold open on error, keep focus ([phone](../../../apps/hospitality/src/components/availability/QuickSetupForm.collapsible.test.tsx)); `?closeSection=` opens Close once and strips param ([e2e](../../../apps/hospitality/e2e/availability-close-section.spec.ts)).
- **Explain, Walk, URLs & i18n**: read-only URL-addressed trace/walk ([explain](../../../apps/hospitality/e2e/availability-explain-day.spec.ts), [walk](../../../apps/hospitality/e2e/availability-walk.spec.ts)); address round-trip ([url](../../../apps/hospitality/src/components/availability/availability-address.test.ts)); glossary bans retired words, `es-MX`/`fr-CA` parity ([glossary](../../../apps/hospitality/src/i18n/availability-glossary.test.ts)).

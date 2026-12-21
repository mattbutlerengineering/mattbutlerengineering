# @mbe/availability

Pure availability engine — no IO, no DB, no clock. Given an availability
snapshot and a request, it decides what is bookable and why (ADR-030). The
current time always comes in as an argument.

## Structure

```
src/
├── index.ts            # Barrel export
├── types.ts            # ServiceDate, Weekday, WEEKDAYS, MINUTES_PER_DAY
├── civil-date.ts       # addDays, weekdayOf, weekdayIndexOf (0 = Sunday, as stored) — via Date.UTC
├── date-rules.ts       # which date rules apply to a day (range, repeat, skips, Tonight) and their labels
├── scope-reach.ts      # coversDate, isHoursRule, SCOPE_HORIZON_DAYS — a stored rule's reach, shared by service and client
├── current-service-date.ts # currentServiceDate — the service day "tonight" means (ADR-029)
├── format-minute.ts    # "10:30 PM" for a service-day minute
├── resolve-day.ts      # resolveDay — the layer stack for one service day, with "Why this day"
├── apply-draft.ts      # applyDraft / applyChanges — a config save's row operations applied purely, for the preview and the save
├── diff-days.ts        # diffDays — per-date seating minutes added/removed between two snapshots (preview)
├── slot-rules.ts       # duration, table fit, conflict, pacing — moved from the reservations service
├── slots.ts            # Capacity, service-day ownership, and booking-request primitives shared by the pipeline
├── trace-day.ts        # traceDay — thin adapter over createPipeline: every candidate time of a day with structured reasons
├── pipeline/           # runPipeline / createPipeline / listSlots — eight-gate pipeline (ADR-037), one reason code, a step record per gate
├── rebook.ts           # rebookOffers — ≤3 open slots in 14 days nearest the original time, else picker
├── legacy-hours.ts     # normalizeLegacyHours — reads the legacy operatingHours shapes; unknown shape/version is a typed failure
├── legacy-migration.ts # buildLegacyConfig — legacy hours + interval + buffer → validated config rows (pure)
├── legacy-projection.ts # projectLegacyOperatingHours — the legacy column as a derived projection of the regular week
├── instant.ts          # serviceDayInstant, localDateTimeOf — the only wall-clock ↔ instant crossing
└── validate-config.ts  # validateConfig — cross-row invariants over the @mbe/types config schemas
```

## Gotchas

- Never construct a `Date` from a `ServiceDate` with the local-time
  constructor — the process time zone leaks in. Go through `civil-date.ts`.
- Config shape lives in `@mbe/types` (`schemas/availability-config.ts`) and is
  structural only. Invariants spanning fields or rows go in `validateConfig`,
  which returns path-addressed issues and never throws.
- `resolveDay` picks the covering assignment with the highest precedence; a
  date no assignment covers is closed (there is no fallback to the regular
  schedule). A service belongs to the day it opens on, so a past-midnight
  service never appears on the next calendar date.
- Layer order is fixed: schedule → use_schedule → special_hours → skip →
  closures → Tonight. A Tonight rule applies only when `startsOn` is the
  requested service date. A skip or an edited date (any row with `seriesId`)
  takes its series out on its own dates. Each `explanation[].removalResult` is
  `resolveDay` with that row removed, so keep `resolveLayers` side-effect free.
- `runPipeline` finds the owning service day from the _planned_ day (closures and
  Tonight stripped), then applies the real one. Otherwise a whole-day closure
  on D−1 (band 0–2880) would swallow D's early-morning seatings.
- `slots.property.test.ts` is the SC Correctness guard (fast-check). If you
  change listing or closure logic and it still passes, check that it can
  still fail.
- `serviceDayInstant` takes minutes past the service day's midnight and
  accepts values ≥ 1440 for services that run past midnight (ADR-029). A
  spring-forward gap returns `null`; a fall-back repeat resolves to its first
  occurrence.

## Commands

```bash
pnpm --dir packages/availability test
pnpm --dir packages/availability typecheck
```

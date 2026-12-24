# Reservations Service Reference — Testing, Backfill & Environment

Back to [docs/reference.md](../reference.md).

## Testing Patterns

### Mocking Database

```typescript
vi.mock("../services/database.js", () => ({
  prisma: {
    venue: { findMany: vi.fn(), findUnique: vi.fn() },
    table: { findMany: vi.fn(), update: vi.fn() },
    reservation: { findMany: vi.fn(), create: vi.fn() },
  },
}));
```

### SSE Event Testing

```typescript
it("broadcasts reservation:created event", async () => {
  const app = await buildApp({ logger: false });
  await app.ready();

  // Track SSE broadcasts
  const broadcasts: unknown[] = [];
  app.reservationEvents.on("reservation:created", (data) => {
    broadcasts.push(data);
  });

  // Create reservation
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/reservations",
    headers: { authorization: `Bearer ${token}` },
    payload: validReservationPayload,
  });

  expect(response.statusCode).toBe(201);
  expect(broadcasts).toHaveLength(1);
  expect(broadcasts[0]).toMatchObject({
    type: "reservation:created",
    data: expect.objectContaining({ id: expect.any(String) }),
  });
});
```

## Availability backfill

`src/scripts/backfill-availability.ts` turns each venue's legacy `operatingHours` into availability rows (#7502). It is run by an operator, once per environment, after the `add_venue_availability` migration is applied. It is not part of `prisma migrate deploy` or the deploy job.

```bash
# Deployed image (matches the Dockerfile CMD):
node --conditions production dist/scripts/backfill-availability.js            # dry run: reports what it would do
node --conditions production dist/scripts/backfill-availability.js --apply    # writes
# Dev checkout (tsx):
pnpm db:backfill-availability [--apply]
```

- It needs `DATABASE_URL` and prints one JSON line per venue, then a `summary` line. Exit code is 1 only if a venue errored.
- It is idempotent: a venue that already has a regular schedule is skipped (`already_migrated`).
- Each venue is its own transaction in its own venue context. A venue whose hours cannot be read is left untouched and reported `unrecognised`: unknown shape or version, a time the parser cannot read on an open day (`unreadable_time`), a past-midnight window longer than 16 hours (`implausible_span`), a bad interval or buffer, or overlapping windows.
- It only inserts, and it never touches `Venue.operatingHours`. Every outcome line (dry run and apply) carries the original `operatingHours` value, so keep the log: it is the backup. `notes.pastMidnightWindows` lists each window read as running past midnight so a typo is visible in the dry run.
- A venue becomes one regular schedule (`Regular week`) with one assignment over every open weekday and one row per service. A service whose hours differ by weekday carries the other hours as day sets (ADR-031); a closed weekday gets no assignment.

### Collapsing day-named schedules

A venue backfilled before this shape holds a regular schedule plus alternate schedules named `<days> hours` ("Thu–Fri hours"). `src/scripts/collapse-day-named-schedules.ts` folds them into the regular week. Run by an operator, per environment that holds such venues; the pipeline never applies it.

```bash
node --conditions production dist/scripts/collapse-day-named-schedules.js            # dry run: reports what it would do
node --conditions production dist/scripts/collapse-day-named-schedules.js --apply    # writes
pnpm db:collapse-day-named-schedules [--apply]                                       # dev checkout (tsx)
```

- A schedule folds only when it is undated, `alternate`, named exactly `<days> hours` and no `use_schedule` rule points at it. Anything else stays a schedule.
- Per venue, in one transaction in its own venue context: compare-and-set `Venue.availabilityVersion` (+1), replace the regular schedule's rows with the encoded week, delete the folded schedules' assignments, archive the schedules. No `AvailabilityChange` row is written.
- Outcomes: `would_collapse` / `collapsed`, `nothing_to_collapse` (re-running is a no-op), `raced` (a Manager saved meanwhile; skipped), `refused` (the result would not validate), `not_found`, `error`. Every `would_collapse` / `collapsed` line carries the rows it replaced and the ids of the rows it created (`created`): keep the log, it is the backup. Rollback is manual: restore the replaced rows, delete the created ones (archived schedules can be unarchived). Exit code is 1 only if a venue errored.

## Environment Variables

| Variable                   | Required   | Description                                                                   |
| -------------------------- | ---------- | ----------------------------------------------------------------------------- |
| `PORT`                     | No         | Service port (default: 3004)                                                  |
| `LOG_LEVEL`                | No         | Logging level (default: info)                                                 |
| `CORS_ORIGINS`             | No         | Comma-separated allowed origins                                               |
| `AUTH_AUTHORITY`           | Yes (prod) | Auth0 domain                                                                  |
| `AUTH_AUDIENCE`            | Yes (prod) | Auth0 API identifier                                                          |
| `DATABASE_URL`             | Yes        | Postgres connection                                                           |
| `MANAGE_TOKEN_SECRET`      | Yes (prod) | HMAC secret for self-service manage/cancel tokens                             |
| `RESEND_API_KEY`           | No         | Resend API key — enables email notifications when set                         |
| `EMAIL_FROM`               | No         | From address for emails (default: reservations@m...com)                       |
| `EAT_SHEET_EMAIL_FROM`     | No         | From address for eat-sheet.com bookings (default: reservations@eat-sheet.com) |
| `MANAGE_BASE_URL`          | No         | Base URL for manage/cancel links in emails                                    |
| `SENTRY_DSN`               | No         | Sentry DSN for error tracking                                                 |
| `STRIPE_SECRET_KEY`        | Yes (prod) | Stripe secret key — required when deposits are enabled                        |
| `STRIPE_WEBHOOK_SECRET`    | Yes (prod) | Stripe webhook signing secret for HMAC verification                           |
| `UNSUBSCRIBE_TOKEN_SECRET` | Yes (prod) | HMAC secret for post-visit-email unsubscribe tokens                           |

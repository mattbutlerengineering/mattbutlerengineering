# Reservations Service Reference — SSE, Integration Points, Venue Scope & RLS

Back to [docs/reference.md](../reference.md).

## Real-time SSE Events

### Event Types

The event vocabulary is owned by `SSE_EVENT_CATALOG` / `SsePayloadMap` in `packages/types/src/sse-events.ts`; do not restate it here. `SseEvent` (also exported as `ReservationEvent` from `services/events.ts`) is a discriminated union: `type` selects the `data` payload, so emitting `guest:lapsing` with a `Reservation` is a compile error. The current event list is tabulated in `apps/hospitality/docs/ARCHITECTURE.md` § Event Types Reference, which a test keeps equal to the catalog.

### SSE Connection

```typescript
// Client connects with venue ID
const eventSource = new EventSource(`/api/v1/events/stream?venueId=${venueId}`, {
  headers: {
    Authorization: `Bearer ${accessToken}`,
  },
});

eventSource.onmessage = (event) => {
  const data = JSON.parse(event.data);
  // Handle based on data.type
};
```

### Reconnection Strategy

- Exponential backoff: 1s, 2s, 4s, ... 30s max
- Uses `Last-Event-ID` for resumption
- Deduplicates using event ID

## Integration Points

The auth rules (which routes require a JWT) stay in [CLAUDE.md § Auth Flow](../../CLAUDE.md#auth-flow).

### Hospitality App

```
Hospitality UI ──> Reservations API ──> SSE ──> Hospitality UI (updates)
```

### Booking Widget

```
Booking Widget ──> GET /public/v1/venues/:slug/availability ──> Time slots
               ──> POST /public/v1/venues/:slug/holds ──> Hold created (venue default 10 m) + x-session-id
               ──> POST /public/v1/venues/:slug/holds/:holdId/confirm ──> Reservation created
               ──> POST /public/v1/venues/:slug/deposits/payment-intent ──> Stripe PaymentIntent (if deposit enabled)
```

### Auth Flow example

```typescript
// Routes use @mbe/auth plugin
fastify.get(
  "/api/v1/reservations",
  {
    preHandler: [fastify.requireAuth],
  },
  async (request) => {
    const { venueId, date } = request.query;
    // Filter by user's accessible venues
  }
);
```

## Venue scope example

The rules for declaring a route's venue stay in [CLAUDE.md § Venue scope](../../CLAUDE.md#venue-scope).

```typescript
fastify.get<{ Querystring: { venueId: string } }>(
  "/",
  { preHandler: requireAuth },
  venueScoped({ venue: "query" }, async (request, reply, { venueId }) => {
    return { data: await thingService.list(venueId) };
  })
);
```

## RLS history

ADR-026 §3.3 records the route-by-route breakage measured on 2026-09-21, before
the `SECURITY DEFINER` resolvers and this FORCE migration. That measurement is
history.

## RLS mechanics & verification details

Per [ADR-026](../../../../docs/adr/ADR-026-postgres-rls-venue-backstop.md),
`venues`, `floor_plans`, `tables`, `guests`, `reservations`, `deposits`, and
`waitlist_entries` carry Postgres `FOR ALL` RLS policies keyed on
`app.venue_id` (`venues` uses its own `id`). This is a database-enforced
backstop, never a replacement for `where: { venueId }`.

- **Context propagation:** `venueScoped` (or `runWithVenueContext` in
  `src/services/venue-context-store.ts`) stores `venueId` in
  `AsyncLocalStorage`. `withVenueScopedQueries`
  (`src/services/venue-scoped-prisma.ts`) opens a `$transaction` and calls
  `setVenueContext(tx, ...)`: first `SET LOCAL ROLE "app_reservations"`
  (`assumeAppRole`), then `SELECT set_config('app.venue_id', <id>, true)` when
  a venue id is set. Explicit `$transaction` call sites (`reservation.ts`,
  `floor-plan.ts`, `book-slot.ts`, `waitlist.ts`) call `setVenueContext`
  directly. When no venue id is resolved, the role is still assumed and
  `app.venue_id` stays unset (default-deny).
- **Venue-self-addressed routes:** `GET/PATCH/DELETE /api/v1/venues/:id` (and
  `/:id/table-statuses`) use `venueScoped({ venue: { from: "params", field: "id" } })`.
  Verified in `src/routes/rls-route-sweep.integration.test.ts`.
- **FORCE & runtime role:** All seven tables carry `FORCE ROW LEVEL SECURITY`
  (`20261009000100_grant_app_reservations_and_force_rls`). Migrations stay on
  the owner role (`DATABASE_URL`). `app_reservations` is `NOLOGIN NOINHERIT`
  (`20261009000000_create_app_reservations_role`). Cross-tenant probe-role proof
  lives in `src/routes/rls-isolation.integration.test.ts`.
- **CI guards:** `src/services/rls-force-coverage.ts` parses committed
  migration SQL (no DB needed) and fails if any RLS-enabled table is unforced
  and absent from `PENDING_FORCE_TABLES` (now empty).
  `src/routes/rls-owner-enforcement.integration.test.ts` proves owner-role
  enforcement against real Postgres without a probe role.
- **Why smoke-testing FORCE as a platform admin misleads:**
  `requireVenueAccess` (`packages/auth/src/fastify/authz.ts`) short-circuits on
  `hasPermission(user, "admin")` before calling the resolver, so an admin (and
  `AUTH_BYPASS_IN_TESTS`) sees `404` (indistinguishable from an empty venue)
  instead of `403`, with no 5xx, Sentry event, or failed health check.
- **Background jobs:** `lapsed-guest-cron.ts` sets per-venue context on its own
  transaction (#5401). `job-worker.ts`'s `BOOKING_REMINDER` / `DAY_OF_REMINDER`
  handlers wrap `deliverReminder` in `runWithVenueContext(payload.venueId, ...)`.
  `handleWaitlistExpiryJob` wraps when `payload.venueId` is present (optional
  only for legacy Redis payloads; see ADR-026 §3.3 item 7).
- **Cross-venue escape hatch:** `app_cross_venue_venues()`
  (`20260920000000_add_cross_venue_read_escape_hatch`) is a `SELECT`-only
  `SECURITY DEFINER` function used only by `getAllVenueIds` and
  `venueService.list`. `grep -rn app_cross_venue_venues` is the full review
  surface. Entity/slug lookups use `app_resolve_venue_id`.

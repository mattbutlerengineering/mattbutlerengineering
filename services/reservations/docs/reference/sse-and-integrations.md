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

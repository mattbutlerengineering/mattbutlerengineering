# Reservations service reference

Domain model, API routes, SSE events, error handling, integration flows, code examples and environment variables for `services/reservations`, moved out of [CLAUDE.md](../CLAUDE.md). The source of truth is the code: `prisma/schema.prisma` for the model and `src/routes/` for the API.

| Topic                                                                                        | File                                                                             |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Domain model — core (VenueGroup, Venue, FloorPlan, Table, Reservation, Guest)                | [reference/domain-model-core.md](./reference/domain-model-core.md)               |
| Domain model — operations (Deposit, WaitlistEntry, ReservationEvent, TableEvent)             | [reference/domain-model-operations.md](./reference/domain-model-operations.md)   |
| API routes — core (Venues, Tables, Floor Plans, Reservations, Holds, Guests, Waitlist, SSE)  | [reference/routes-core.md](./reference/routes-core.md)                           |
| API routes — availability (availability, v2 config, closures, Tonight, holiday decisions)    | [reference/routes-availability.md](./reference/routes-availability.md)           |
| API routes — payments & public booking widget (Deposits, Stripe webhook, `/public/v1`)       | [reference/routes-payments-public.md](./reference/routes-payments-public.md)     |
| Real-time SSE, integration points, venue scope example & RLS history                         | [reference/sse-and-integrations.md](./reference/sse-and-integrations.md)         |
| Error codes — manage-token, public booking, unsubscribe & tables                             | [reference/error-codes-booking.md](./reference/error-codes-booking.md)           |
| Error codes — availability gate, closures, Tonight, Problem `type` URIs & response shape     | [reference/error-codes-availability.md](./reference/error-codes-availability.md) |
| Testing patterns, availability backfill, day-named schedule collapse & environment variables | [reference/testing-and-ops.md](./reference/testing-and-ops.md)                   |

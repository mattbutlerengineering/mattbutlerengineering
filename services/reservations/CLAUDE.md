# Reservations Service

Fastify + Prisma service for restaurant reservation and table management. Port **3004**.

## Reference

Domain model, API routes, SSE events, error codes, testing examples and env vars: [docs/reference.md](./docs/reference.md). Integrations: [docs/reference/sse-and-integrations.md](./docs/reference/sse-and-integrations.md).

## Auth Flow

- **JWT required:** all `/api/v1/*` except `/api/v1/stripe/webhook` (incl. `/api/v1/availability/*`, which also requires venue membership).
- **Unauthenticated:** `/health`, `/ready`, `/api/v1/stripe/webhook`, all `/public/v1/*`.

## Invariants

- Every `Table.status` change must call `recordTableEvent(tx, …)` in the same transaction (`src/services/table-event-coverage.test.ts`).
- Every `reservation` mutation or deposit status CAS must call `recordReservationEvent` in the same function, or be allowlisted with a reason (`src/services/reservation-event-coverage.test.ts`).

## Postgres Row-Level Security (RLS) Backstop

Per [ADR-026](../../docs/adr/ADR-026-postgres-rls-venue-backstop.md), `venues`, `floor_plans`, `tables`, `guests`, `reservations`, `deposits`, and `waitlist_entries` carry `FOR ALL` + `FORCE ROW LEVEL SECURITY` policies keyed on `app.venue_id` (`venues` uses `id`). Always keep application `where: { venueId }` filters; RLS is a fail-closed backstop. Full mechanics and history: [docs/reference/sse-and-integrations.md § RLS mechanics & verification details](./docs/reference/sse-and-integrations.md#rls-mechanics--verification-details).

- **Context:** entered via `venueScoped` or explicit `runWithVenueContext` (`src/services/venue-context-store.ts`). `withVenueScopedQueries` (`src/services/venue-scoped-prisma.ts`) opens a `$transaction`, runs `SET LOCAL ROLE "app_reservations"` (`assumeAppRole`), then `set_config('app.venue_id', <id>, true)` if set (unset = default-deny). Explicit `$transaction` sites call `setVenueContext` directly.
- **Role:** `app_reservations` (`NOLOGIN NOINHERIT`); migrations stay on the owner (`DATABASE_URL`). Health/readiness `SELECT 1` skip `assumeAppRole`.
- **CI guards:** `src/services/rls-force-coverage.ts` enforces zero unforced RLS tables (`PENDING_FORCE_TABLES` is empty); `src/routes/rls-owner-enforcement.integration.test.ts` proves owner-role enforcement against real Postgres; `src/routes/rls-isolation.integration.test.ts` tests probe-role isolation.
- **Never smoke-test FORCE as a platform admin** (or via `AUTH_BYPASS_IN_TESTS`): `requireVenueAccess` short-circuits on `"admin"` before resolving, producing a silent `404` indistinguishable from an empty venue (no 5xx/Sentry alert) instead of `403`.
- **Background/scheduled jobs** touching the 7 tables MUST wrap execution in `runWithVenueContext(venueId, …)` and document it.
- **Cross-venue escape hatch:** only `app_cross_venue_venues()` (`SELECT`-only `SECURITY DEFINER`, used by `getAllVenueIds` and `venueService.list`). Entity/slug resolution uses `app_resolve_venue_id`.

## Venue scope

Every `/api/v1` route declares its venue once in `src/routes/venue-scope.ts` (never manually combine `requireVenueAccess` + resolver + `runWithVenueContext`). Denied requests never enter a context. Example: [docs/reference/sse-and-integrations.md § Venue scope example](./docs/reference/sse-and-integrations.md#venue-scope-example).

- **`venue:`** direct key (`"query" | "body" | "params"` or `{ from, field, missing }`), entity (`{ entity, key, notFound, load? }` via `app_resolve_venue_id`), or custom (`{ resolve, label, notFound }`).
- **`access:`** `"member"` (default), `"authenticated"`, or `{ owner: (entity) => email }`.
- **Unauthenticated siblings** (keep route-level `config.rateLimit`): `publicVenueScoped` (`src/routes/public-venue-scope.ts`, slug via `app_resolve_venue_id`, pre-lookup checks in `before`) and `manageTokenScoped` (`src/routes/manage-token-scope.ts`).
- **Genuinely unscoped routes:** add to `UNSCOPED_ROUTES` in `src/routes/venue-scope-coverage.test.ts` with a reason (`pending-migration` is forbidden). Admin fan-out uses `requireVenueAccess` + `inNamedVenueContext` (`src/routes/named-venue.ts`).
- **New routes need an RLS sweep fixture** in `src/routes/rls-route-sweep.fixtures.ts` (or `fixtures-public.ts`). Run `pnpm exec vitest run src/routes/venue-scope-coverage.test.ts` (no DB needed).

## Commands

```bash
pnpm dev / start / build / build:openapi
pnpm test / test:contract / test:watch / test:coverage
pnpm lint / typecheck
pnpm db:generate / db:push / db:migrate / db:migrate:deploy / db:migrate:status
pnpm db:seed-demo-venue / db:studio
```

## Environment Variables & Testing

Required: `DATABASE_URL`. Required in prod: `AUTH_AUTHORITY`, `AUTH_AUDIENCE`, `MANAGE_TOKEN_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `UNSUBSCRIBE_TOKEN_SECRET`. Full env table and DB/SSE test mocking examples: [docs/reference/testing-and-ops.md](./docs/reference/testing-and-ops.md).

## Public demo venue

Canonical slug: **`demo-bistro`** (`DEMO_VENUE_SLUG` in `src/services/demo-venue.ts`). Idempotent one-shot seeder (not part of `migrate.sh`): `node --conditions production dist/scripts/seed-demo-venue.js` (dev: `pnpm db:seed-demo-venue`).

## Guest phone backfill

Until it has run, look guests up by phone through `guestService.findByPhone` or `findOrCreate`, never the `venueId_phone` key directly: they also match phones stored in the old format (#14563) or without a country code (#14400).

`node --conditions production dist/scripts/merge-guest-phones.js` (#14314) rewrites guest phones stored before normalisation, adds the venue's country code to numbers without one (#14400; set the country in the venue's address first), and merges profiles that share a number. Dry run by default. `--apply` deletes the absorbed profiles and cannot be undone: take a backup, check each `merged` entry of the dry run, run it while no venue is open, and save the applied report (the only record of what went where). First check that no reservation has a guest but no `venue_id`: row-level security hides those, so they would lose their guest. Profiles that may be different people are listed under `review` and left alone.

## Related Docs

- [SSE Documentation](../../apps/hospitality/docs/ARCHITECTURE.md#pattern-3-real-time-sse)
- [Cross-Service Flows](../../docs/CROSS-SERVICE-FLOWS.md)
- [API Versioning](../../docs/API-VERSIONING.md)

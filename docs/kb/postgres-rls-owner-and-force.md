---
summary: RLS inert on table owner and BYPASSRLS fails on DO: FORCE + app_reservations role + plpgsql DEFINER policy + runWithVenueContext().
sources: services/reservations/src/services/rls-force-coverage.ts, services/reservations/src/services/venue-context-store.ts, services/reservations/prisma/migrations/20260920000000_add_cross_venue_read_escape_hatch/migration.sql, services/reservations/prisma/migrations/20261009000100_grant_app_reservations_and_force_rls/migration.sql, docs/adr/ADR-026-postgres-rls-venue-backstop.md
verified: 91c83623b12938e6813cf4aa3ee9b2850216a1c4
related: stripe-deposit-webhook-quirks
---

# Postgres RLS: Owner Role, FORCE, and Async Context

## Non-superuser owner & why `BYPASSRLS` was rejected

- DigitalOcean Managed Postgres grants no true superuser and no `BYPASSRLS` attribute (`CREATE ROLE app_rls_bypass NOLOGIN BYPASSRLS` fails even for `doadmin` with `CREATEROLE`). Measured on Postgres 16.13 (ADR-026 §3).
- `ENABLE ROW LEVEL SECURITY` alone is inert against a table's owner. The seven venue tables (`venues`, `floor_plans`, `tables`, `guests`, `reservations`, `deposits`, `waitlist_entries`) are forced in `20261009000100_grant_app_reservations_and_force_rls`, alongside the `app_reservations` (`NOLOGIN NOINHERIT`) role granted to `CURRENT_USER` (not the reverse).
- `PENDING_FORCE_TABLES` in `rls-force-coverage.ts` is empty; adding an eighth RLS-enabled table without `FORCE` fails CI even without Postgres attached.

## Cross-venue escape hatch (`app_cross_venue_venues`)

- A plain `SECURITY DEFINER` function owned by the table owner **fails under `FORCE`** (returns 0 rows) because `current_user` is the owner that `FORCE` restricts.
- The hatch is the composition: `app_cross_venue_venues(p_venue_group_id)` sets `app.cross_venue = 'on'` transaction-locally inside its body, and an additive `FOR SELECT` policy on `venues` admits rows when both the marker is `'on'` and `pg_has_role(current_user, relowner, 'USAGE')` holds. Writes stay blocked by `venue_isolation`.
- Must be `LANGUAGE plpgsql` (not `sql`, which can be inlined out of the marker context).
- Cannot use `CREATE FUNCTION ... SET app.cross_venue = 'on'`: a non-superuser owner fails with `permission denied to set parameter`.

## Transaction & AsyncLocalStorage invariant

- `set_config(..., is_local=true)` evaporates on auto-committed single Prisma queries; every query runs inside its own transaction or `inVenueTransaction`.
- Wrong: `enterVenueContext` (`.enterWith()`) after an `await` inside a preHandler — mutates the microtask instead of the caller continuation, leaking venue context one request late.
- Right: `runWithVenueContext(venueId, fn)` (`AsyncLocalStorage.run`).

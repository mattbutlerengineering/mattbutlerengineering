# Reservations Service Reference — Domain Model (Operations)

Back to [docs/reference.md](../reference.md). See also [Core entities](./domain-model-core.md).

## Domain Model (Operations)

### Deposit

Payment hold associated with a reservation. One deposit per reservation (`reservationId` is unique).

```typescript
interface Deposit {
  id: string;
  reservationId: string; // unique — one deposit per reservation
  amountCents: number;
  currency: string; // ISO code, lowercase (e.g. "usd")
  status: DepositStatus;
  stripePaymentIntentId: string | null;
  stripeCustomerId: string | null;
  heldAt: Date | null;
  appliedAt: Date | null;
  refundedAt: Date | null;
  forfeitedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

type DepositStatus = "pending" | "held" | "applied" | "refunded" | "partial_refunded" | "forfeited";

type DepositType = "flat" | "per_person"; // stored on Venue.depositType
```

**Lifecycle:**

```
pending ──(payment_intent.succeeded webhook)──> held
held    ──(capture / full no-show)──> applied | forfeited
held    ──(free cancellation / visit completed)──> refunded
held    ──(late cancel / partial no-show)──> partial_refunded
```

`partial_refunded` is used when a late cancellation fee or a sub-100% no-show
fee applies: the hold is captured and the un-charged remainder is partially
refunded to the guest. A full `forfeited` is reserved for the true 100% case.

Stripe PaymentIntents are created with **manual capture** (authorize-only hold). The webhook transitions `pending → held` when the payment is authorized. Completing the visit releases it (`held → refunded`): a deposit is only a guarantee, never part of the bill. If the release fails, the visit stays completed, the failure is logged, and a sweep tries again every 6 hours for 3 days. Staff actions can also capture (`held → applied`), refund (`held → refunded`), or forfeit (`held → forfeited`).

### WaitlistEntry

Walk-in queue entry for a venue.

```typescript
interface WaitlistEntry {
  id: string;
  venueId: string;
  partySize: number;
  guestName: string;
  guestPhone: string;
  position: number;
  estimatedWaitMinutes: number | null; // null = no estimate (no fitting table); never 0
  status: WaitlistStatus;
  notifiedAt: Date | null;
  expiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

type WaitlistStatus = "waiting" | "notified" | "seated" | "expired" | "cancelled";
```

### ReservationEvent

Append-only log of what happened to a reservation (the `reservations` row stays the source of truth; no backfill). `venueId` is NOT NULL so rows pass FORCE RLS `WITH CHECK` — reservations with a NULL `venueId` get no events. `app_reservations` holds `SELECT, INSERT` only on `reservation_events` (no UPDATE/DELETE), so append-only is enforced by the database.

```typescript
interface ReservationEvent {
  id: string;
  reservationId: string; // FK → reservations, ON DELETE CASCADE
  venueId: string; // FK → venues, ON DELETE CASCADE
  kind: string;
  actorType: string;
  actorId: string | null;
  fromState: unknown | null; // JSON snapshot
  toState: unknown | null; // JSON snapshot
  createdAt: Date;
}
```

Every new `reservation` mutation or deposit status CAS must call `recordReservationEvent` in the same function (transaction), or be added to `ALLOWLIST` in `src/services/reservation-event-coverage.test.ts` with a written reason; that guard fails `CI Gate` otherwise, and also fails a stale allowlist entry.

### TableEvent

Append-only log of every `Table.status` transition (the `tables` row stays the source of truth; no backfill, no read endpoint yet). Written by `recordTableEvent(tx, …)` in the same transaction as the change: `tableService.updateStatus` (staff actor, or system with no user) and the walk-in seat in `createWalkIn` (carries the new `reservationId`). A CAS-lost or rolled-back change writes nothing. `venueId` is NOT NULL so rows pass FORCE RLS `WITH CHECK` — tables with a NULL `venueId` get no events. `app_reservations` holds `SELECT, INSERT` only on `table_events`, so append-only is enforced by the database. Any new code path that changes `Table.status` must call `recordTableEvent` too.

```typescript
interface TableEvent {
  id: string;
  tableId: string; // FK → tables, ON DELETE CASCADE
  venueId: string; // FK → venues, ON DELETE CASCADE
  fromStatus: TableStatus;
  toStatus: TableStatus;
  actorType: "staff" | "system";
  actorId: string | null;
  reservationId: string | null; // plain column, not a FK
  createdAt: Date;
}
```

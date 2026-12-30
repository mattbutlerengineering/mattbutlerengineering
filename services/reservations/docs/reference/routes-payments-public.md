# Reservations Service Reference — API Routes (Payments & Public Widget)

Back to [docs/reference.md](../reference.md). See also [Core routes](./routes-core.md) and [Availability routes](./routes-availability.md).

## API Routes (Payments & Public Widget)

### Deposits (authenticated)

| Method | Path                                     | Description                                                                        |
| ------ | ---------------------------------------- | ---------------------------------------------------------------------------------- |
| POST   | `/api/v1/deposits`                       | Create deposit in `pending` state                                                  |
| GET    | `/api/v1/deposits?reservationId=`        | Operator visibility: look up a reservation's deposit, or `null` if none            |
| GET    | `/api/v1/deposits?venueId=&date=`        | Deposit-exposure dashboard: list all deposits for a venue's reservations on a date |
| GET    | `/api/v1/deposits/:id`                   | Get deposit by ID                                                                  |
| POST   | `/api/v1/deposits/:id/capture`           | Apply (capture) a `held` deposit                                                   |
| POST   | `/api/v1/deposits/:id/refund`            | Refund a `held` deposit                                                            |
| POST   | `/api/v1/deposits/:id/forfeit`           | Forfeit a `held` deposit (no-show)                                                 |
| POST   | `/api/v1/deposits/:id/retry-refund`      | Send again a refund that failed later at the guest's bank                          |
| POST   | `/api/v1/deposits/:id/settle-refund`     | Mark a failed refund as paid another way, so it is never sent again                |
| GET    | `/api/v1/deposits/owed-refunds?venueId=` | List the bookings whose guest is still owed a deposit refund                       |

### Stripe Webhook (unauthenticated)

| Method | Path                     | Description                                            |
| ------ | ------------------------ | ------------------------------------------------------ |
| POST   | `/api/v1/stripe/webhook` | Receive Stripe events; verifies signature via raw body |

Handled event types: `payment_intent.succeeded` (`pending → held`), `payment_intent.amount_capturable_updated` (`pending → held` — the actual event a manual-capture authorization fires; `succeeded` only fires later, on capture), `payment_intent.canceled` on a `held` deposit branches on Stripe's own `cancellation_reason` — `automatic` (Stripe's ~7-day auto-expiry, nobody decided to cancel) goes to `uncollectable`, unified with the no-show/forfeit capture-failure path's own label for the identical "authorization died before capture" condition; every other reason, including `null`/unset (what our own `cancelPaymentIntent` call sends) and a dashboard cancel, is a deliberate release and goes to `refunded` via the same path a staff-initiated refund uses (#5725 item 3, MEDIUM-3). `charge.refunded` (`held → refunded`; for a deposit already `applied`/`forfeited`/`partial_refunded` — a dashboard-issued refund after our own capture — reconciles `postCaptureRefundCents` against Stripe's `amount_refunded` minus any `refundAmountCents` leg `refundPartial` already issued itself, monotonically, without changing `status`, #5725). `charge.refund.updated` (a refund tagged `leg=closureRefund` that Stripe reports `failed`/`canceled` moves its reservation's `done` closure outcome to `failed` so Manager Retry re-runs it; ignored when a newer live closure refund exists, and answers 500 while the outcome is still `pending` so Stripe redelivers, #7794; a failed refund tagged `leg=refundPartial` writes what the guest is still owed to `refundOwedCents`, read from Stripe's own total, #15129). The Stripe endpoint must be subscribed to this event.

Raw body access is required for HMAC signature verification — this route must be registered before any JSON body parsers.

### Public Booking Widget (no auth)

| Method | Path                                              | Description                             |
| ------ | ------------------------------------------------- | --------------------------------------- |
| GET    | `/public/v1/venues/:slug`                         | Get public venue info                   |
| GET    | `/public/v1/venues/:slug/availability`            | Get available slots (public)            |
| POST   | `/public/v1/venues/:slug/holds`                   | Create hold (public)                    |
| GET    | `/public/v1/venues/:slug/holds/:holdId`           | Get hold status (public)                |
| DELETE | `/public/v1/venues/:slug/holds/:holdId`           | Release hold (public)                   |
| POST   | `/public/v1/venues/:slug/holds/:holdId/confirm`   | Confirm hold → reservation (public)     |
| POST   | `/public/v1/venues/:slug/reservations`            | Confirm hold → reservation (public)     |
| POST   | `/public/v1/venues/:slug/waitlist`                | Join the walk-in waitlist (public)      |
| GET    | `/public/v1/venues/:slug/waitlist/status?token=`  | Live position + wait estimate (public)  |
| POST   | `/public/v1/venues/:slug/deposits/payment-intent` | Create Stripe PaymentIntent for deposit |
| GET    | `/public/v1/reservations/manage`                  | Get reservation via manage token        |
| PATCH  | `/public/v1/reservations/manage`                  | Modify reservation via manage token     |
| DELETE | `/public/v1/reservations/manage`                  | Cancel reservation via manage token     |
| GET    | `/public/v1/reservations/confirm`                 | Confirm attendance via token            |

The public deposit route creates a Stripe PaymentIntent (manual capture) and a `Deposit` record in `pending` state, returning the `clientSecret` for Stripe.js to confirm on the frontend.
It requires the `x-session-id` of the booking session that confirmed the
reservation (`Reservation.originSessionId`, copied from the hold by
`confirmHold`), compared in constant time before any Stripe call; a missing
header, a mismatch, or a reservation with no originating session (created
outside the widget) is a 403 (#6304).

Every `/holds` route above requires the `x-session-id` returned at hold
creation (a high-entropy capability token) for reads, releases and confirms —
the hold id is a guessable cuid and is never treated as proof of ownership.
`…/holds/:holdId/confirm` (#4487) is what the booking widget uses; the older
`…/reservations` route does the same job but takes the hold id in the body,
performs no session check, and requires `guestName` + `guestEmail`.
